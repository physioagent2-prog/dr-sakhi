package com.drsakhi.app.ui.patients

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.ClinicApi
import com.drsakhi.app.data.Options
import com.drsakhi.app.data.PatientInput
import com.drsakhi.app.data.userMessage
import com.drsakhi.app.ui.components.DateField
import com.drsakhi.app.ui.components.DropdownField
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.FormField
import com.drsakhi.app.ui.components.FullScreenLoading
import com.drsakhi.app.ui.components.ScreenScaffold
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PatientFormState(
    val form: PatientInput = PatientInput(fullName = ""),
    val loading: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val savedId: String? = null,
)

class PatientFormViewModel(private val api: ClinicApi, private val patientId: String?) : ViewModel() {
    private val _state = MutableStateFlow(PatientFormState(loading = patientId != null))
    val state: StateFlow<PatientFormState> = _state.asStateFlow()

    init {
        if (patientId != null) {
            viewModelScope.launch {
                try {
                    val p = api.patient(patientId)
                    _state.update { it.copy(form = p.toInput(), loading = false) }
                } catch (e: Exception) {
                    _state.update { it.copy(loading = false, error = e.userMessage()) }
                }
            }
        }
    }

    fun edit(change: (PatientInput) -> PatientInput) = _state.update { it.copy(form = change(it.form), error = null) }

    fun save() {
        val s = _state.value
        if (s.busy) return
        val form = s.form.copy(
            fullName = s.form.fullName.trim(),
            email = s.form.email?.trim()?.ifBlank { null },
            phone = s.form.phone.trim(),
        )
        if (form.fullName.isEmpty()) {
            _state.update { it.copy(error = "Enter the patient's full name") }
            return
        }
        _state.update { it.copy(busy = true, error = null) }
        viewModelScope.launch {
            try {
                val saved = if (patientId == null) api.createPatient(form) else api.updatePatient(patientId, form)
                _state.update { it.copy(busy = false, savedId = saved.id) }
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, error = e.userMessage()) }
            }
        }
    }
}

@Composable
fun PatientFormScreen(patientId: String?, onBack: () -> Unit, onSaved: (String) -> Unit) {
    val deps = LocalDeps.current
    val vm: PatientFormViewModel = viewModel { PatientFormViewModel(deps.api, patientId) }
    val state by vm.state.collectAsState()
    LaunchedEffect(state.savedId) { state.savedId?.let(onSaved) }

    ScreenScaffold(title = if (patientId == null) "New patient" else "Edit patient", onBack = onBack) { padding ->
        if (state.loading) {
            FullScreenLoading()
            return@ScreenScaffold
        }
        val f = state.form
        Column(
            Modifier.padding(padding).imePadding().fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            FormField("Full name *", f.fullName, { v -> vm.edit { it.copy(fullName = v) } }, Modifier.testTag("fullName"))
            DateField("Date of birth", f.dateOfBirth, { v -> vm.edit { it.copy(dateOfBirth = v) } }, allowClear = true)
            DropdownField("Gender", f.gender, Options.genders, { v -> vm.edit { it.copy(gender = v) } }, display = { it.ifBlank { "Not set" } })
            FormField("Phone", f.phone, { v -> vm.edit { it.copy(phone = v) } }, keyboardType = KeyboardType.Phone, modifier = Modifier.testTag("phone"))
            FormField("Email", f.email.orEmpty(), { v -> vm.edit { it.copy(email = v) } }, keyboardType = KeyboardType.Email)
            FormField("Address", f.address, { v -> vm.edit { it.copy(address = v) } }, lines = 2)
            FormField("Occupation", f.occupation, { v -> vm.edit { it.copy(occupation = v) } })
            FormField("Medical history", f.medicalHistory, { v -> vm.edit { it.copy(medicalHistory = v) } }, lines = 4)
            ErrorBanner(state.error)
            Button(
                onClick = vm::save,
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("savePatient"),
            ) { Text(if (state.busy) "Saving…" else if (patientId == null) "Add patient" else "Save changes") }
        }
    }
}
