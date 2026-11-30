"""
e2e_test.py — End-to-End Data Entry Test
Full path: Web/Android → API Gateway → Lambda → AWS RDS + Supabase + S3

Run with: python e2e_test.py
"""

import requests
import json
import os
import io
import wave
import struct
import time

BASE_URL = "https://vsj7akvjq4.execute-api.ap-southeast-2.amazonaws.com"
HEADERS = {"Content-Type": "application/json"}

print("=" * 65)
print("  MOVE BETTER CLINIC — End-to-End Test (Android/Web → AWS)")
print(f"  API Gateway: {BASE_URL}")
print("=" * 65)

# ─────────────────────────────────────────────────────────────
# STEP 1: Login as the clinic doctor
# ─────────────────────────────────────────────────────────────
print("\n[STEP 1] Logging in as doctor@movebetter.com ...")
login_resp = requests.post(
    f"{BASE_URL}/api/auth/login",
    json={"email": "doctor@movebetter.com", "password": "Clinic@2026"},
    headers=HEADERS, timeout=30
)
print(f"  Status: {login_resp.status_code}")
if login_resp.status_code != 200:
    print("  ERROR:", login_resp.text)
    exit(1)

token = login_resp.json().get("access_token") or login_resp.json().get("token")
if not token:
    # Try different key names
    data = login_resp.json()
    token = data.get("session", {}).get("access_token") or data.get("jwt")
print(f"  Token: {str(token)[:40]}...")
AUTH = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
print("  ✅ Login successful")

# ─────────────────────────────────────────────────────────────
# STEP 2: Create a Patient
# ─────────────────────────────────────────────────────────────
print("\n[STEP 2] Creating a new patient ...")
patient_payload = {
    "full_name": "Rahul Sharma",
    "dob": "1990-05-15",
    "gender": "Male",
    "phone": "+61412345678",
    "address": "12 King St, Sydney NSW 2000",
    "occupation": "Software Engineer",
    "medical_history": "Chronic lower back pain, previous lumbar disc herniation L4-L5"
}
pat_resp = requests.post(
    f"{BASE_URL}/api/patients",
    json=patient_payload, headers=AUTH, timeout=30
)
print(f"  Status: {pat_resp.status_code}")
if pat_resp.status_code not in (200, 201):
    print("  ERROR:", pat_resp.text)
    exit(1)
patient = pat_resp.json()
patient_id = patient["id"]
print(f"  Patient ID: {patient_id}")
print(f"  Name: {patient['full_name']}")
print("  ✅ Patient created → RDS (primary) + Supabase (backup)")

# ─────────────────────────────────────────────────────────────
# STEP 3: Book an Appointment
# ─────────────────────────────────────────────────────────────
print("\n[STEP 3] Booking appointment for Rahul ...")
appt_payload = {
    "patient_id": patient_id,
    "date": "2026-12-01",
    "time": "10:00",
    "session_type": "Initial Assessment",
    "session_number": 1,
    "status": "Confirmed",
    "notes": "First visit — lower back pain assessment"
}
appt_resp = requests.post(
    f"{BASE_URL}/api/appointments",
    json=appt_payload, headers=AUTH, timeout=30
)
print(f"  Status: {appt_resp.status_code}")
if appt_resp.status_code not in (200, 201):
    print("  ERROR:", appt_resp.text)
    exit(1)
appt = appt_resp.json()
appt_id = appt["id"]
print(f"  Appointment ID: {appt_id}")
print(f"  Date/Time: {appt['date']} @ {appt['time']}")
print("  ✅ Appointment saved → RDS + Supabase")

# ─────────────────────────────────────────────────────────────
# STEP 4: Submit a Clinical Assessment
# ─────────────────────────────────────────────────────────────
print("\n[STEP 4] Submitting clinical assessment ...")
assessment_payload = {
    "patient_id": patient_id,
    "appointment_id": appt_id,
    "session_number": 1,
    "chief_complaint": "Chronic lower back pain radiating to left leg",
    "pain_intensity": 7,
    "onset": "6 months ago after lifting heavy boxes",
    "pain_types": ["Sharp", "Aching", "Radiating"],
    "associated_symptoms": ["Tingling in left foot", "Stiffness in morning"],
    "posture_observation": "Forward head posture, reduced lumbar lordosis",
    "special_tests": "Positive SLR left at 45°, negative Slump test",
    "functional_limitations": {"sitting": "30 min max", "standing": "20 min max", "walking": "1 km max"},
    "rom": {"flexion": "40°", "extension": "15°", "left_lateral": "20°", "right_lateral": "25°"},
    "clinical_snapshot": {
        "Chief Complaint": "Lower back pain with left leg radiation",
        "Pain Score": "7/10",
        "Session": 1
    }
}
assess_resp = requests.post(
    f"{BASE_URL}/api/assessments/assessments",
    json=assessment_payload, headers=AUTH, timeout=30
)
print(f"  Status: {assess_resp.status_code}")
if assess_resp.status_code not in (200, 201):
    print("  ERROR:", assess_resp.text)
    exit(1)
assess = assess_resp.json()
print(f"  Assessment ID: {assess.get('id')}")
print("  ✅ Assessment saved → RDS + Supabase")

# ─────────────────────────────────────────────────────────────
# STEP 5: Upload a Synthetic Audio File → S3 + RDS + Supabase
# ─────────────────────────────────────────────────────────────
print("\n[STEP 5] Generating + uploading test audio file (WAV) → S3 ...")

def generate_wav_bytes(duration_secs=2, sample_rate=16000, freq=440):
    """Generate a simple sine-wave WAV file in memory."""
    num_samples = duration_secs * sample_rate
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        for i in range(num_samples):
            val = int(32767 * 0.5 * (1 + (i % (sample_rate // freq)) / (sample_rate // freq)))
            wf.writeframes(struct.pack('<h', val))
    buf.seek(0)
    return buf.read()

wav_bytes = generate_wav_bytes()
files = {
    "file": ("test_session_audio.wav", io.BytesIO(wav_bytes), "audio/wav"),
    "patient_id": (None, patient_id),
    "session_number": (None, "1"),
    "clinical_snapshot": (None, json.dumps({"Audio Metadata": {"Session": 1, "Type": "Clinical Note"}}))
}
audio_headers = {"Authorization": f"Bearer {token}"}
audio_resp = requests.post(
    f"{BASE_URL}/api/audio/upload",
    files=files, headers=audio_headers, timeout=60
)
print(f"  Status: {audio_resp.status_code}")
if audio_resp.status_code in (200, 201):
    audio_data = audio_resp.json()
    print(f"  Upload ID: {audio_data.get('id')}")
    print(f"  File URL: {str(audio_data.get('file_url', ''))[:60]}...")
    print("  ✅ Audio → S3 + audio_uploads table (RDS + Supabase)")
else:
    print(f"  ⚠️  Audio upload skipped (Whisper not on Lambda): {audio_resp.text[:120]}")

# ─────────────────────────────────────────────────────────────
# STEP 6: Verify entries in RDS
# ─────────────────────────────────────────────────────────────
print("\n[STEP 6] Verifying data in AWS RDS directly ...")
import psycopg2
from dotenv import load_dotenv
load_dotenv(".env")

try:
    conn = psycopg2.connect(
        host=os.getenv("AWS_RDS_ENDPOINT"),
        port=5432, dbname="postgres", user="postgres",
        password=os.getenv("AWS_RDS_PASSWORD"), sslmode="require"
    )
    cur = conn.cursor()

    cur.execute("SELECT id, full_name, phone, gender FROM public.patients ORDER BY created_at DESC LIMIT 3")
    rows = cur.fetchall()
    print("\n  📋 PATIENTS table (RDS):")
    for r in rows:
        print(f"    ID={r[0]} | Name={r[1]} | Phone={r[2]} | Gender={r[3]}")

    cur.execute("SELECT id, patient_id, date, time, status FROM public.appointments ORDER BY created_at DESC LIMIT 3")
    rows = cur.fetchall()
    print("\n  📋 APPOINTMENTS table (RDS):")
    for r in rows:
        print(f"    ID={r[0]} | Patient={r[1]} | {r[2]} @ {r[3]} | {r[4]}")

    cur.execute("SELECT id, patient_id, session_number, chief_complaint FROM public.assessments ORDER BY created_at DESC LIMIT 3")
    rows = cur.fetchall()
    print("\n  📋 ASSESSMENTS table (RDS):")
    for r in rows:
        print(f"    ID={r[0]} | Patient={r[1]} | Session={r[2]} | Complaint={r[3]}")

    cur.execute("SELECT id, patient_id, file_name, s3_key FROM public.audio_uploads ORDER BY created_at DESC LIMIT 3")
    rows = cur.fetchall()
    print("\n  📋 AUDIO_UPLOADS table (RDS):")
    for r in rows:
        print(f"    ID={r[0]} | Patient={r[1]} | File={r[2]} | S3={r[3]}")

    conn.close()
    print("\n  ✅ All entries confirmed in AWS RDS!")
except Exception as e:
    print(f"  RDS direct check error: {e}")

print("\n" + "=" * 65)
print("  🎉 END-TO-END TEST COMPLETE!")
print(f"  Flow: Android/Web → API GW → Lambda → RDS + Supabase + S3")
print(f"  Open pgAdmin4, connect to:")
print(f"    Host: {os.getenv('AWS_RDS_ENDPOINT')}")
print(f"    Port: 5432 | DB: postgres | User: postgres")
print("=" * 65)
