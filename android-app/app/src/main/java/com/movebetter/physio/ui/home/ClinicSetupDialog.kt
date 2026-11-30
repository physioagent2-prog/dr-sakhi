package com.movebetter.physio.ui.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.movebetter.physio.data.repository.ClinicProfile
import com.movebetter.physio.data.repository.ClinicRepository
import com.movebetter.physio.ui.theme.MidBlue
import com.movebetter.physio.ui.theme.Muted
import com.movebetter.physio.ui.theme.Navy
import com.movebetter.physio.ui.theme.SurfaceSoft
import com.movebetter.physio.ui.theme.White
import kotlinx.coroutines.launch

private val DEFAULT_DAYS = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
private val DURATION_OPTIONS = listOf(30, 45, 60)

private val DEFAULT_MACHINES = listOf(
    "IFT", "TENS", "Therapeutic Ultrasound", "Muscle Stimulator (EMS)",
    "SWD (Short Wave Diathermy)", "Cervical/Lumbar Traction",
    "Laser Therapy (LLLT)", "Paraffin Wax Bath", "Shockwave Therapy",
    "CPM Machine", "Infrared Lamp (IRR)"
)

private val DEFAULT_INSTRUMENTS = listOf(
    "TheraBands (Resistance Loops)", "Dumbbells", "Ankle/Wrist Weight Cuffs",
    "Swiss Ball (Physio Ball)", "Wobble / Balance Board", "Foam Roller",
    "Shoulder Wheel", "Overhead Wall Pulley", "Parallel Bars",
    "Static Cycle", "Treadmill", "Quadriceps Table", "Grip Putty"
)

private val DEFAULT_MEDICINES_CONSUMABLES = listOf(
    "Diclofenac Gel", "Pain Relief / Cryo Spray", "Ultrasound Gel",
    "Kinesio Tape (K-Tape)", "Rigid Sports Tape", "Dry Needling Needles",
    "Cupping Therapy Set", "Hot Packs / Ice Packs",
    "Cervical Collar / Lumbar Belt / Knee Brace"
)

private val DEFAULT_SPECIALIZATIONS = listOf(
    "Orthopedic & Spine", "Sports Rehab", "Neurological Rehab",
    "Post-Operative Rehab", "Geriatric Care", "Pediatric", "Women's Health"
)

private fun splitTimingRange(range: String): Pair<String, String> {
    val parts = range.split("-").map { it.trim() }
    return if (parts.size == 2) parts[0] to parts[1] else "" to ""
}

private fun formatTimingRange(start: String, end: String): String {
    return when {
        start.isNotBlank() && end.isNotBlank() -> "$start - $end"
        start.isNotBlank() -> start
        end.isNotBlank() -> end
        else -> ""
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ClinicSetupDialog(
    uid: String,
    initialProfile: ClinicProfile?,
    isFirstTime: Boolean,
    onSaved: (ClinicProfile) -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var currentStep by remember { mutableIntStateOf(1) }
    var isSaving by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    // Step 1 States
    var clinicName by remember(initialProfile) { mutableStateOf(initialProfile?.clinicName.orEmpty()) }
    var qualification by remember(initialProfile) { mutableStateOf(initialProfile?.qualification.orEmpty()) }
    var regNumber by remember(initialProfile) { mutableStateOf(initialProfile?.regNumber.orEmpty()) }
    var address by remember(initialProfile) { mutableStateOf(initialProfile?.address.orEmpty()) }
    val selectedDays = remember(initialProfile) {
        mutableStateListOf<String>().apply {
            addAll(initialProfile?.workingDays.orEmpty())
        }
    }

    val initialMorning = remember(initialProfile) { splitTimingRange(initialProfile?.morningTiming.orEmpty()) }
    val initialEvening = remember(initialProfile) { splitTimingRange(initialProfile?.eveningTiming.orEmpty()) }

    var morningStart by remember(initialProfile) { mutableStateOf(initialMorning.first) }
    var morningEnd by remember(initialProfile) { mutableStateOf(initialMorning.second) }
    var eveningStart by remember(initialProfile) { mutableStateOf(initialEvening.first) }
    var eveningEnd by remember(initialProfile) { mutableStateOf(initialEvening.second) }

    // Active Time Picker Target: "morningStart", "morningEnd", "eveningStart", "eveningEnd"
    var activeTimePickerTarget by remember { mutableStateOf<String?>(null) }

    var sessionDuration by remember(initialProfile) { mutableIntStateOf(initialProfile?.sessionDurationMins ?: 0) }
    var homeVisit by remember(initialProfile) { mutableStateOf(initialProfile?.homeVisitAvailable ?: false) }

    // Step 2: Machines
    val selectedMachines = remember(initialProfile) {
        mutableStateListOf<String>().apply { addAll(initialProfile?.machines.orEmpty()) }
    }
    var customMachineInput by remember { mutableStateOf("") }

    // Step 3: Instruments
    val selectedInstruments = remember(initialProfile) {
        mutableStateListOf<String>().apply { addAll(initialProfile?.instruments.orEmpty()) }
    }
    var customInstrumentInput by remember { mutableStateOf("") }

    // Step 4: Consumables, Medicines & Specialties
    val selectedMedicines = remember(initialProfile) {
        mutableStateListOf<String>().apply { addAll(initialProfile?.consumablesMedicines.orEmpty()) }
    }
    var customMedicineInput by remember { mutableStateOf("") }
    val selectedSpecialties = remember(initialProfile) {
        mutableStateListOf<String>().apply { addAll(initialProfile?.specializations.orEmpty()) }
    }

    Dialog(
        onDismissRequest = { if (!isSaving) onDismiss() },
        properties = DialogProperties(
            dismissOnBackPress = !isSaving,
            dismissOnClickOutside = false,
            usePlatformDefaultWidth = false
        )
    ) {
        Surface(
            modifier = Modifier
                .fillMaxSize()
                .padding(12.dp),
            shape = RoundedCornerShape(20.dp),
            color = White,
            shadowElevation = 8.dp
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(18.dp)
            ) {
                // Top Bar with Back Button
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedButton(
                        onClick = onDismiss,
                        enabled = !isSaving,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, Navy.copy(alpha = 0.25f))
                    ) {
                        Text("← Back", color = Navy, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }

                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (isFirstTime) "Clinic Setup" else "Edit Clinic Setup",
                            fontSize = 19.sp,
                            fontWeight = FontWeight.Bold,
                            color = Navy
                        )
                        Text(
                            text = "AI uses your inventory for realistic plans",
                            fontSize = 11.sp,
                            color = Muted
                        )
                    }
                }

                Spacer(Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    val stepTitle = when (currentStep) {
                        1 -> "Step 1/4: Clinic & Timing"
                        2 -> "Step 2/4: Electrotherapy Machines"
                        3 -> "Step 3/4: Exercise Instruments"
                        else -> "Step 4/4: Medicines & Specialties"
                    }
                    Text(stepTitle, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = MidBlue)
                    Text("${currentStep * 25}%", fontSize = 12.sp, color = Muted)
                }
                Spacer(Modifier.height(6.dp))
                LinearProgressIndicator(
                    progress = { currentStep / 4f },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(6.dp),
                    color = MidBlue,
                    trackColor = SurfaceSoft
                )

                Spacer(Modifier.height(14.dp))

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    when (currentStep) {
                        1 -> {
                            OutlinedTextField(
                                value = clinicName,
                                onValueChange = { clinicName = it },
                                label = { Text("Clinic Name *") },
                                placeholder = { Text("e.g. Move Better Physiotherapy") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = qualification,
                                onValueChange = { qualification = it },
                                label = { Text("Doctor Qualification") },
                                placeholder = { Text("e.g. BPT, MPT (Ortho)") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = regNumber,
                                onValueChange = { regNumber = it },
                                label = { Text("Council Registration No.") },
                                placeholder = { Text("e.g. GSCPT-XXXX") },
                                singleLine = true,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = address,
                                onValueChange = { address = it },
                                label = { Text("Clinic Full Address") },
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            )

                            Text("Working Days", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy)
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                DEFAULT_DAYS.forEach { day ->
                                    val selected = selectedDays.contains(day)
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            if (selected) selectedDays.remove(day) else selectedDays.add(day)
                                        },
                                        label = { Text(day) },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }

                            // Morning Time Selector
                            TimeRangeSelectorCard(
                                title = "Morning Timing",
                                startTime = morningStart,
                                endTime = morningEnd,
                                onSelectStart = { activeTimePickerTarget = "morningStart" },
                                onSelectEnd = { activeTimePickerTarget = "morningEnd" },
                                onClear = {
                                    morningStart = ""
                                    morningEnd = ""
                                }
                            )

                            // Evening Time Selector
                            TimeRangeSelectorCard(
                                title = "Evening Timing",
                                startTime = eveningStart,
                                endTime = eveningEnd,
                                onSelectStart = { activeTimePickerTarget = "eveningStart" },
                                onSelectEnd = { activeTimePickerTarget = "eveningEnd" },
                                onClear = {
                                    eveningStart = ""
                                    eveningEnd = ""
                                }
                            )

                            Text("Average Session Duration", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy)
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                DURATION_OPTIONS.forEach { mins ->
                                    FilterChip(
                                        selected = sessionDuration == mins,
                                        onClick = { sessionDuration = mins },
                                        label = { Text("$mins Mins") },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }

                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(SurfaceSoft, RoundedCornerShape(12.dp))
                                    .padding(horizontal = 14.dp, vertical = 8.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Home Visit Available?", fontWeight = FontWeight.Medium, color = Navy)
                                Switch(checked = homeVisit, onCheckedChange = { homeVisit = it })
                            }
                        }

                        2 -> {
                            Text(
                                "Select Electrotherapy Machines in Your Clinic:",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                color = Navy
                            )
                            val allMachines = (DEFAULT_MACHINES + selectedMachines).distinct()
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                allMachines.forEach { item ->
                                    val selected = selectedMachines.contains(item)
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            if (selected) selectedMachines.remove(item) else selectedMachines.add(item)
                                        },
                                        label = { Text(item) },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }
                            CustomItemAdder(
                                value = customMachineInput,
                                onValueChange = { customMachineInput = it },
                                placeholder = "Add other machine (e.g. Biofeedback)",
                                onAdd = {
                                    val clean = customMachineInput.trim()
                                    if (clean.isNotBlank() && !selectedMachines.contains(clean)) {
                                        selectedMachines.add(clean)
                                    }
                                    customMachineInput = ""
                                }
                            )
                        }

                        3 -> {
                            Text(
                                "Select Exercise & Rehab Instruments:",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                color = Navy
                            )
                            val allInstruments = (DEFAULT_INSTRUMENTS + selectedInstruments).distinct()
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                allInstruments.forEach { item ->
                                    val selected = selectedInstruments.contains(item)
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            if (selected) selectedInstruments.remove(item) else selectedInstruments.add(item)
                                        },
                                        label = { Text(item) },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }
                            CustomItemAdder(
                                value = customInstrumentInput,
                                onValueChange = { customInstrumentInput = it },
                                placeholder = "Add other instrument (e.g. Bosu Ball)",
                                onAdd = {
                                    val clean = customInstrumentInput.trim()
                                    if (clean.isNotBlank() && !selectedInstruments.contains(clean)) {
                                        selectedInstruments.add(clean)
                                    }
                                    customInstrumentInput = ""
                                }
                            )
                        }

                        4 -> {
                            Text(
                                "Topical Medicines, Gels & Consumables:",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                color = Navy
                            )
                            val allMeds = (DEFAULT_MEDICINES_CONSUMABLES + selectedMedicines).distinct()
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                allMeds.forEach { item ->
                                    val selected = selectedMedicines.contains(item)
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            if (selected) selectedMedicines.remove(item) else selectedMedicines.add(item)
                                        },
                                        label = { Text(item) },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }
                            CustomItemAdder(
                                value = customMedicineInput,
                                onValueChange = { customMedicineInput = it },
                                placeholder = "Add medicine / supplement (e.g. Vitamin D3)",
                                onAdd = {
                                    val clean = customMedicineInput.trim()
                                    if (clean.isNotBlank() && !selectedMedicines.contains(clean)) {
                                        selectedMedicines.add(clean)
                                    }
                                    customMedicineInput = ""
                                }
                            )

                            Spacer(Modifier.height(6.dp))
                            Text(
                                "Clinic Specializations:",
                                fontWeight = FontWeight.SemiBold,
                                fontSize = 14.sp,
                                color = Navy
                            )
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                DEFAULT_SPECIALIZATIONS.forEach { spec ->
                                    val selected = selectedSpecialties.contains(spec)
                                    FilterChip(
                                        selected = selected,
                                        onClick = {
                                            if (selected) selectedSpecialties.remove(spec) else selectedSpecialties.add(spec)
                                        },
                                        label = { Text(spec) },
                                        colors = FilterChipDefaults.filterChipColors(
                                            selectedContainerColor = MidBlue,
                                            selectedLabelColor = White
                                        )
                                    )
                                }
                            }
                        }
                    }
                }

                if (errorMessage != null) {
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = errorMessage ?: "",
                        color = MaterialTheme.colorScheme.error,
                        fontSize = 12.sp
                    )
                }

                Spacer(Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    if (currentStep > 1) {
                        OutlinedButton(
                            onClick = {
                                errorMessage = null
                                currentStep -= 1
                            },
                            enabled = !isSaving,
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Text("Previous", color = Navy)
                        }
                    }

                    Button(
                        onClick = {
                            errorMessage = null
                            if (currentStep < 4) {
                                if (currentStep == 1 && clinicName.isBlank()) {
                                    errorMessage = "Please enter your Clinic Name to continue."
                                } else {
                                    currentStep += 1
                                }
                            } else {
                                isSaving = true
                                val profile = ClinicProfile(
                                    uid = uid,
                                    clinicName = clinicName.trim(),
                                    qualification = qualification.trim(),
                                    regNumber = regNumber.trim(),
                                    address = address.trim(),
                                    workingDays = selectedDays.toList(),
                                    morningTiming = formatTimingRange(morningStart, morningEnd),
                                    eveningTiming = formatTimingRange(eveningStart, eveningEnd),
                                    sessionDurationMins = if (sessionDuration > 0) sessionDuration else 45,
                                    homeVisitAvailable = homeVisit,
                                    machines = selectedMachines.toList(),
                                    instruments = selectedInstruments.toList(),
                                    consumablesMedicines = selectedMedicines.toList(),
                                    specializations = selectedSpecialties.toList()
                                )
                                scope.launch {
                                    val result = ClinicRepository.saveClinicProfile(uid, profile)
                                    isSaving = false
                                    result.onSuccess { saved ->
                                        onSaved(saved)
                                    }.onFailure { err ->
                                        errorMessage = err.localizedMessage ?: "Failed to save clinic profile."
                                    }
                                }
                            }
                        },
                        enabled = !isSaving,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = MidBlue)
                    ) {
                        if (isSaving) {
                            CircularProgressIndicator(
                                color = White,
                                strokeWidth = 2.dp,
                                modifier = Modifier
                                    .height(20.dp)
                                    .width(20.dp)
                            )
                        } else {
                            Text(
                                text = if (currentStep < 4) "Next" else "Save & Finish",
                                color = White,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }
        }
    }

    // Quick Tap Time Picker Modal
    if (activeTimePickerTarget != null) {
        val currentVal = when (activeTimePickerTarget) {
            "morningStart" -> morningStart
            "morningEnd" -> morningEnd
            "eveningStart" -> eveningStart
            else -> eveningEnd
        }
        val defaultPeriod = if (activeTimePickerTarget?.startsWith("morning") == true) "AM" else "PM"
        val dialogTitle = when (activeTimePickerTarget) {
            "morningStart" -> "Morning Start Time"
            "morningEnd" -> "Morning End Time"
            "eveningStart" -> "Evening Start Time"
            else -> "Evening End Time"
        }

        QuickTimePickerDialog(
            title = dialogTitle,
            initialTime = currentVal,
            defaultPeriod = defaultPeriod,
            onConfirm = { picked ->
                when (activeTimePickerTarget) {
                    "morningStart" -> morningStart = picked
                    "morningEnd" -> morningEnd = picked
                    "eveningStart" -> eveningStart = picked
                    "eveningEnd" -> eveningEnd = picked
                }
                activeTimePickerTarget = null
            },
            onDismiss = { activeTimePickerTarget = null }
        )
    }
}

@Composable
private fun TimeRangeSelectorCard(
    title: String,
    startTime: String,
    endTime: String,
    onSelectStart: () -> Unit,
    onSelectEnd: () -> Unit,
    onClear: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(SurfaceSoft, RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, color = Navy)
            if (startTime.isNotBlank() || endTime.isNotBlank()) {
                Text(
                    text = "Clear",
                    fontSize = 12.sp,
                    color = MidBlue,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.clickable { onClear() }
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            TimeSlotBox(
                label = "Start Time",
                value = startTime,
                onClick = onSelectStart,
                modifier = Modifier.weight(1f)
            )
            Text("to", fontSize = 13.sp, color = Muted, fontWeight = FontWeight.Medium)
            TimeSlotBox(
                label = "End Time",
                value = endTime,
                onClick = onSelectEnd,
                modifier = Modifier.weight(1f)
            )
        }
    }
}

@Composable
private fun TimeSlotBox(
    label: String,
    value: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier.clickable { onClick() },
        shape = RoundedCornerShape(10.dp),
        color = White,
        border = BorderStroke(1.dp, if (value.isNotBlank()) MidBlue else Navy.copy(alpha = 0.2f))
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
            Text(label, fontSize = 10.sp, color = Muted)
            Spacer(Modifier.height(2.dp))
            Text(
                text = value.ifBlank { "Select time" },
                fontSize = 13.sp,
                fontWeight = if (value.isNotBlank()) FontWeight.SemiBold else FontWeight.Normal,
                color = if (value.isNotBlank()) Navy else Muted
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickTimePickerDialog(
    title: String,
    initialTime: String,
    defaultPeriod: String,
    onConfirm: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val parsedParts = remember(initialTime) {
        val regex = Regex("""^(\d{1,2}):(\d{2})\s*(AM|PM)$""", RegexOption.IGNORE_CASE)
        val match = regex.find(initialTime.trim())
        if (match != null) {
            Triple(
                match.groupValues[1].padStart(2, '0'),
                match.groupValues[2],
                match.groupValues[3].uppercase()
            )
        } else {
            Triple("09", "00", defaultPeriod)
        }
    }

    var selectedHour by remember { mutableStateOf(parsedParts.first) }
    var selectedMinute by remember { mutableStateOf(parsedParts.second) }
    var selectedPeriod by remember { mutableStateOf(parsedParts.third) }

    val hours = listOf("01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12")
    val minutes = listOf("00", "15", "30", "45")
    val periods = listOf("AM", "PM")

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = White,
        title = {
            Column {
                Text(title, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = Navy)
                Spacer(Modifier.height(4.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(SurfaceSoft, RoundedCornerShape(10.dp))
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "$selectedHour:$selectedMinute $selectedPeriod",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Bold,
                        color = MidBlue
                    )
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Hour", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Navy)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    hours.forEach { hr ->
                        FilterChip(
                            selected = selectedHour == hr,
                            onClick = { selectedHour = hr },
                            label = { Text(hr) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = MidBlue,
                                selectedLabelColor = White
                            )
                        )
                    }
                }

                Text("Minute", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Navy)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    minutes.forEach { min ->
                        FilterChip(
                            selected = selectedMinute == min,
                            onClick = { selectedMinute = min },
                            label = { Text(":$min") },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = MidBlue,
                                selectedLabelColor = White
                            )
                        )
                    }
                }

                Text("AM / PM", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Navy)
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    periods.forEach { per ->
                        FilterChip(
                            selected = selectedPeriod == per,
                            onClick = { selectedPeriod = per },
                            label = { Text(per, fontWeight = FontWeight.Bold) },
                            colors = FilterChipDefaults.filterChipColors(
                                selectedContainerColor = Navy,
                                selectedLabelColor = White
                            )
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(
                onClick = { onConfirm("$selectedHour:$selectedMinute $selectedPeriod") },
                colors = ButtonDefaults.buttonColors(containerColor = MidBlue),
                shape = RoundedCornerShape(10.dp)
            ) {
                Text("Set Time", color = White, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = Muted)
            }
        }
    )
}

@Composable
private fun CustomItemAdder(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    onAdd: () -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            placeholder = { Text(placeholder, fontSize = 13.sp) },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.weight(1f)
        )
        Button(
            onClick = onAdd,
            shape = RoundedCornerShape(12.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Navy),
            modifier = Modifier.height(54.dp)
        ) {
            Text("+ Add", color = White)
        }
    }
}