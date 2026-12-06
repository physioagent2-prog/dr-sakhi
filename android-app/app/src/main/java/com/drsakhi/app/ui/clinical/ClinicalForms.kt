package com.drsakhi.app.ui.clinical

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import com.drsakhi.app.LocalDeps
import com.drsakhi.app.data.Assessment
import com.drsakhi.app.data.Exercise
import com.drsakhi.app.data.Options
import com.drsakhi.app.data.SessionPlan
import com.drsakhi.app.data.TreatmentPlan
import com.drsakhi.app.data.userMessage
import com.drsakhi.app.ui.Format
import com.drsakhi.app.ui.components.ChoiceChips
import com.drsakhi.app.ui.components.DropdownField
import com.drsakhi.app.ui.components.ErrorBanner
import com.drsakhi.app.ui.components.FormField
import com.drsakhi.app.ui.components.LoadingBox
import com.drsakhi.app.ui.components.SectionCard
import com.drsakhi.app.ui.components.SuccessBanner
import com.drsakhi.app.ui.theme.Muted
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class RecordState<T>(
    val draft: T,
    val loading: Boolean = true,
    val busy: Boolean = false,
    val error: String? = null,
    val notice: String? = null,
    val savedAt: String? = null,
)

/** Loads one clinical record for a session, keeps an editable draft and saves it back. */
class ClinicalRecordViewModel<T>(
    empty: T,
    private val load: suspend () -> T?,
    private val save: suspend (T) -> T,
    private val updatedAt: (T) -> String?,
) : ViewModel() {
    private val _state = MutableStateFlow(RecordState(empty))
    val state: StateFlow<RecordState<T>> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            try {
                val record = load()
                _state.update {
                    if (record == null) it.copy(loading = false)
                    else it.copy(draft = record, loading = false, savedAt = updatedAt(record))
                }
            } catch (e: Exception) {
                _state.update { it.copy(loading = false, error = e.userMessage()) }
            }
        }
    }

    fun edit(change: (T) -> T) = _state.update { it.copy(draft = change(it.draft), notice = null) }

    fun save() {
        if (_state.value.busy) return
        _state.update { it.copy(busy = true, error = null, notice = null) }
        viewModelScope.launch {
            try {
                val saved = save(_state.value.draft)
                _state.update { it.copy(busy = false, draft = saved, savedAt = updatedAt(saved), notice = "Saved") }
            } catch (e: Exception) {
                _state.update { it.copy(busy = false, error = e.userMessage()) }
            }
        }
    }
}

private fun toggle(list: List<String>, item: String) = if (item in list) list - item else list + item

@Composable
private fun <T> RecordShell(
    title: String,
    state: RecordState<T>,
    onSave: () -> Unit,
    content: @Composable () -> Unit,
) {
    SectionCard(
        title = title,
        trailing = {
            Text(
                state.savedAt?.let { "Saved ${Format.date(it)}" } ?: "Not saved yet",
                color = Muted,
                style = MaterialTheme.typography.labelSmall,
            )
        },
    ) {
        if (state.loading) {
            LoadingBox()
        } else {
            content()
            ErrorBanner(state.error)
            SuccessBanner(state.notice)
            Button(
                onClick = onSave,
                enabled = !state.busy,
                modifier = Modifier.fillMaxWidth().height(48.dp).testTag("saveRecord"),
            ) { Text(if (state.busy) "Saving…" else "Save") }
        }
    }
}

@Composable
fun AssessmentForm(patientId: String, session: Int) {
    val api = LocalDeps.current.api
    val vm: ClinicalRecordViewModel<Assessment> = viewModel(key = "assessment-$patientId-$session") {
        ClinicalRecordViewModel(
            empty = Assessment(sessionNumber = session),
            load = { api.latestAssessment(patientId, session) },
            save = { api.saveAssessment(patientId, it.copy(sessionNumber = session)) },
            updatedAt = { it.updatedAt },
        )
    }
    val state by vm.state.collectAsState()
    val d = state.draft
    RecordShell("Assessment · session $session", state, vm::save) {
        FormField("Chief complaint", d.chiefComplaint, { v -> vm.edit { it.copy(chiefComplaint = v) } }, lines = 2, modifier = Modifier.testTag("chiefComplaint"))
        Column {
            Text("Pain score: ${d.painScore}/10", style = MaterialTheme.typography.labelLarge)
            Slider(
                value = d.painScore.toFloat(),
                onValueChange = { v -> vm.edit { it.copy(painScore = v.toInt()) } },
                valueRange = 0f..10f,
                steps = 9,
                modifier = Modifier.testTag("painScore"),
            )
        }
        FormField("Onset", d.onset, { v -> vm.edit { it.copy(onset = v) } }, placeholder = "e.g. 3 months ago, after lifting")
        Text("Pain type", style = MaterialTheme.typography.labelLarge)
        ChoiceChips(Options.painTypes, d.painTypes, { t -> vm.edit { it.copy(painTypes = toggle(it.painTypes, t)) } })
        FormField("Associated symptoms", d.symptoms, { v -> vm.edit { it.copy(symptoms = v) } }, lines = 3)
        FormField("Posture observation", d.postureObservation, { v -> vm.edit { it.copy(postureObservation = v) } }, lines = 3)
        FormField("Range of motion", d.rangeOfMotion, { v -> vm.edit { it.copy(rangeOfMotion = v) } }, lines = 3)
        FormField("Special tests", d.specialTests, { v -> vm.edit { it.copy(specialTests = v) } }, lines = 3)
        FormField("Functional limitations", d.functionalLimitations, { v -> vm.edit { it.copy(functionalLimitations = v) } }, lines = 3)
        FormField("Session notes / transcript", d.transcript, { v -> vm.edit { it.copy(transcript = v) } }, lines = 5)
    }
}

@Composable
fun SessionPlanForm(patientId: String, session: Int) {
    val api = LocalDeps.current.api
    val vm: ClinicalRecordViewModel<SessionPlan> = viewModel(key = "session-plan-$patientId-$session") {
        ClinicalRecordViewModel(
            empty = SessionPlan(sessionNumber = session),
            load = { api.latestSessionPlan(patientId, session) },
            save = { api.saveSessionPlan(patientId, it.copy(sessionNumber = session)) },
            updatedAt = { it.updatedAt },
        )
    }
    val state by vm.state.collectAsState()
    val d = state.draft
    RecordShell("Session plan · session $session", state, vm::save) {
        FormField("Short-term goals", d.shortTermGoals, { v -> vm.edit { it.copy(shortTermGoals = v) } }, lines = 3, modifier = Modifier.testTag("shortTermGoals"))
        FormField("Long-term goals", d.longTermGoals, { v -> vm.edit { it.copy(longTermGoals = v) } }, lines = 3)
        FormField("Frequency", d.frequency, { v -> vm.edit { it.copy(frequency = v) } }, placeholder = "e.g. 3 times a week")
        FormField(
            "Duration (weeks)",
            d.durationWeeks?.toString().orEmpty(),
            { v -> vm.edit { it.copy(durationWeeks = v.filter(Char::isDigit).take(3).toIntOrNull()?.coerceIn(1, 104)) } },
            keyboardType = KeyboardType.Number,
        )
        Text("Modalities", style = MaterialTheme.typography.labelLarge)
        ChoiceChips(Options.modalities, d.modalities, { m -> vm.edit { it.copy(modalities = toggle(it.modalities, m)) } })
        DropdownField("Status", d.status, Options.planStatuses, { s -> vm.edit { it.copy(status = s) } })
        FormField("Therapist notes", d.therapistNotes, { v -> vm.edit { it.copy(therapistNotes = v) } }, lines = 4)
    }
}

@Composable
fun TreatmentPlanForm(patientId: String, session: Int) {
    val api = LocalDeps.current.api
    val vm: ClinicalRecordViewModel<TreatmentPlan> = viewModel(key = "treatment-plan-$patientId-$session") {
        ClinicalRecordViewModel(
            empty = TreatmentPlan(sessionNumber = session),
            load = { api.latestTreatmentPlan(patientId, session) },
            save = { plan ->
                api.saveTreatmentPlan(
                    patientId,
                    plan.copy(sessionNumber = session, exercises = plan.exercises.filter { it.name.isNotBlank() }),
                )
            },
            updatedAt = { it.updatedAt },
        )
    }
    val state by vm.state.collectAsState()
    val d = state.draft
    fun setEx(i: Int, change: (Exercise) -> Exercise) =
        vm.edit { p -> p.copy(exercises = p.exercises.mapIndexed { j, x -> if (j == i) change(x) else x }) }

    RecordShell("Treatment plan · session $session", state, vm::save) {
        FormField("Plan", d.content, { v -> vm.edit { it.copy(content = v) } }, lines = 6, modifier = Modifier.testTag("planContent"))
        Text("Home exercises", style = MaterialTheme.typography.labelLarge)
        if (d.exercises.isEmpty()) Text("No exercises yet.", color = Muted)
        d.exercises.forEachIndexed { i, x ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    FormField("Exercise ${i + 1}", x.name, { v -> setEx(i) { it.copy(name = v) } }, Modifier.weight(1f).testTag("exercise:$i"))
                    IconButton(onClick = { vm.edit { p -> p.copy(exercises = p.exercises.filterIndexed { j, _ -> j != i }) } }) {
                        Icon(Icons.Default.Close, contentDescription = "Remove exercise")
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FormField(
                        "Sets", x.sets.toString(),
                        { v -> setEx(i) { it.copy(sets = v.filter(Char::isDigit).take(3).toIntOrNull() ?: 0) } },
                        Modifier.width(90.dp), keyboardType = KeyboardType.Number,
                    )
                    FormField(
                        "Reps", x.reps.toString(),
                        { v -> setEx(i) { it.copy(reps = v.filter(Char::isDigit).take(3).toIntOrNull() ?: 0) } },
                        Modifier.width(90.dp), keyboardType = KeyboardType.Number,
                    )
                    FormField("Notes", x.notes, { v -> setEx(i) { it.copy(notes = v) } }, Modifier.weight(1f))
                }
            }
        }
        OutlinedButton(
            onClick = { vm.edit { it.copy(exercises = it.exercises + Exercise()) } },
            modifier = Modifier.testTag("addExercise"),
        ) {
            Icon(Icons.Default.Add, contentDescription = null)
            Text("Add exercise")
        }
        DropdownField("Status", d.status, Options.planStatuses, { s -> vm.edit { it.copy(status = s) } })
    }
}
