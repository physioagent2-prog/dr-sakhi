package com.drsakhi.app.ui.assistant

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.userMessage
import com.drsakhi.app.ui.components.ScreenScaffold
import com.drsakhi.app.ui.theme.Border
import com.drsakhi.app.ui.theme.Danger
import com.drsakhi.app.ui.theme.Muted
import com.drsakhi.app.ui.theme.Navy
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ChatMessage(val fromUser: Boolean, val text: String, val failed: Boolean = false)

data class ChatState(val messages: List<ChatMessage> = emptyList(), val sending: Boolean = false)

class AssistantViewModel(private val api: ClinicApi) : ViewModel() {
    private val _state = MutableStateFlow(ChatState())
    val state: StateFlow<ChatState> = _state.asStateFlow()

    fun send(text: String) {
        val message = text.trim()
        if (message.isEmpty() || _state.value.sending) return
        _state.update { it.copy(messages = it.messages + ChatMessage(true, message), sending = true) }
        viewModelScope.launch {
            val reply = try {
                ChatMessage(false, api.chat(message))
            } catch (e: Exception) {
                ChatMessage(false, e.userMessage(), failed = true)
            }
            _state.update { it.copy(messages = it.messages + reply, sending = false) }
        }
    }
}

@Composable
fun AssistantScreen() {
    val deps = LocalDeps.current
    val vm: AssistantViewModel = viewModel { AssistantViewModel(deps.api) }
    val state by vm.state.collectAsState()
    var input by rememberSaveable { mutableStateOf("") }
    val list = rememberLazyListState()
    LaunchedEffect(state.messages.size) { if (state.messages.isNotEmpty()) list.animateScrollToItem(state.messages.size - 1) }

    ScreenScaffold(title = "AI assistant") { padding ->
        Column(Modifier.padding(padding).fillMaxSize().imePadding()) {
            LazyColumn(
                Modifier.weight(1f).fillMaxWidth(),
                state = list,
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (state.messages.isEmpty()) {
                    item {
                        Text(
                            "Ask about exercises, treatment ideas or how to explain a condition to a patient. " +
                                "Answers are suggestions only. Use your clinical judgement.",
                            color = Muted,
                        )
                    }
                }
                items(state.messages) { m -> Bubble(m) }
                if (state.sending) item { CircularProgressIndicator(Modifier.padding(8.dp)) }
            }
            Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    placeholder = { Text("Ask the assistant…") },
                    modifier = Modifier.weight(1f).testTag("chatInput"),
                    maxLines = 4,
                )
                IconButton(
                    onClick = {
                        vm.send(input)
                        input = ""
                    },
                    enabled = input.isNotBlank() && !state.sending,
                    modifier = Modifier.testTag("chatSend"),
                ) { Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send") }
            }
        }
    }
}

@Composable
private fun Bubble(m: ChatMessage) {
    Box(Modifier.fillMaxWidth(), contentAlignment = if (m.fromUser) Alignment.CenterEnd else Alignment.CenterStart) {
        Text(
            m.text,
            color = when {
                m.fromUser -> Color.White
                m.failed -> Danger
                else -> Color.Unspecified
            },
            modifier = Modifier
                .widthIn(max = 320.dp)
                .background(if (m.fromUser) Navy else Color.White, RoundedCornerShape(14.dp))
                .border(1.dp, if (m.fromUser) Navy else Border, RoundedCornerShape(14.dp))
                .padding(12.dp)
                .testTag(if (m.fromUser) "userMsg" else "botMsg"),
        )
    }
}
