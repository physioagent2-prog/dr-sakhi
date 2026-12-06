"""Copy records made before clinic isolation into their clinic's keys. Nothing is deleted.

Before this release, patients, appointments and clinical records were stored without a clinic
(PATIENT#<id>, APPT#<id>, SLOT#...). This script gives each one a home:

* a patient goes to the clinic of the doctor who created it (its `created_by` user),
* its assessments, plans and voice notes go with it,
* an appointment and its time-slot lock go with their patient,
* clinic memberships get the new team-list key.

The old items stay where they are, marked with `migrated_to`, so nothing is lost and the script can be
run again safely (it copies only what is new or changed since the last run).

Run from backend/ with AWS credentials for the account (your computer, not the Lambda):

    python -m scripts.migrate_tenancy --table drsakhi-test                 # dry run: shows what would happen
    python -m scripts.migrate_tenancy --table drsakhi-test --apply         # copy
    python -m scripts.migrate_tenancy --table drsakhi-test --merge-into you@clinic.com --apply
                                        # put every old record into one clinic (yours) instead

Records whose creator is unknown are listed and skipped unless --orphans-to EMAIL is given.
"""

import argparse
import sys
from collections import Counter, defaultdict

import boto3
from boto3.dynamodb.conditions import Attr

CHILD_PREFIXES = ("ASSESSMENT#", "SESSIONPLAN#", "TREATMENTPLAN#", "VOICENOTE#")


def scan_all(table):
    kwargs = {}
    while True:
        resp = table.scan(**kwargs)
        yield from resp.get("Items", [])
        if "LastEvaluatedKey" not in resp:
            return
        kwargs["ExclusiveStartKey"] = resp["LastEvaluatedKey"]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--table", required=True)
    ap.add_argument("--region", default="ap-southeast-2")
    ap.add_argument("--apply", action="store_true", help="write the copies (default: dry run)")
    ap.add_argument("--merge-into", default="", help="email whose clinic receives every old record")
    ap.add_argument("--orphans-to", default="", help="email whose clinic receives records with an unknown creator")
    args = ap.parse_args()

    table = boto3.resource("dynamodb", region_name=args.region).Table(args.table)
    items = list(scan_all(table))
    print(f"Read {len(items)} items from {args.table}")

    users = {i["id"]: i for i in items if i.get("type") == "user" and i["PK"].startswith("USER#")}
    by_email = {u["email"]: u for u in users.values()}
    members = [i for i in items if i.get("type") == "clinic_member" and i["PK"].startswith("MEMBER#")]
    clinic_of_user = {}
    for m in members:
        if m.get("status", "active") == "active":
            clinic_of_user[m["user_id"]] = m["clinic_id"]

    def clinic_for_email(email: str) -> str:
        u = by_email.get(email.lower())
        if not u:
            sys.exit(f"No account with email {email}")
        return clinic_of_user.get(u["id"], u["id"])

    merge_clinic = clinic_for_email(args.merge_into) if args.merge_into else ""
    orphan_clinic = clinic_for_email(args.orphans_to) if args.orphans_to else ""

    def clinic_for_user(user_id: str) -> str:
        if merge_clinic:
            return merge_clinic
        if user_id in users:
            return clinic_of_user.get(user_id, user_id)
        return orphan_clinic

    legacy_patients = {i["PK"][8:]: i for i in items if i["PK"].startswith("PATIENT#") and i["SK"] == "PROFILE"}
    legacy_children = [i for i in items if i["PK"].startswith("PATIENT#") and i["SK"].startswith(CHILD_PREFIXES)]
    legacy_appts = {i["PK"][5:]: i for i in items if i["PK"].startswith("APPT#") and i["SK"] == "APPT"}
    legacy_slots = [i for i in items if i["PK"].startswith("SLOT#") and i["SK"] == "SLOT"]
    existing_keys = {(i["PK"], i["SK"]): i for i in items if i["PK"].startswith("CLINIC#")}

    patient_clinic = {pid: clinic_for_user(p.get("created_by", "")) for pid, p in legacy_patients.items()}
    appt_clinic = {aid: patient_clinic.get(a.get("patient_id", ""), "") for aid, a in legacy_appts.items()}

    plan = []  # (legacy item, new item)
    skipped = Counter()

    def add(old: dict, new: dict) -> None:
        cur = existing_keys.get((new["PK"], new["SK"]))
        if cur and str(cur.get("updated_at", "")) >= str(old.get("updated_at", "")) and cur.get("migrated_from"):
            skipped["already copied"] += 1
            return
        plan.append((old, new))

    for pid, p in legacy_patients.items():
        c = patient_clinic[pid]
        if not c:
            skipped["patient with unknown creator"] += 1
            print(f"  ! patient {pid} ({p.get('full_name', '?')}): creator {p.get('created_by')!r} unknown - skipped")
            continue
        base = f"CLINIC#{c}"
        add(p, {**p, "PK": f"{base}#PATIENT#{pid}", "GSI1PK": f"{base}#PATIENT", "clinic_id": c,
                "version": p.get("version", 1), "migrated_from": p["PK"]})
    for ch in legacy_children:
        pid = ch["PK"][8:]
        c = patient_clinic.get(pid, "")
        if not c:
            skipped["clinical record of skipped patient"] += 1
            continue
        add(ch, {**ch, "PK": f"CLINIC#{c}#PATIENT#{pid}", "clinic_id": c, "migrated_from": ch["PK"]})
    for aid, a in legacy_appts.items():
        c = appt_clinic[aid]
        if not c:
            skipped["appointment of skipped patient"] += 1
            continue
        base = f"CLINIC#{c}"
        add(a, {**a, "PK": f"{base}#APPT#{aid}", "GSI1PK": f"{base}#APPT",
                "GSI2PK": f"{base}#PATIENT#{a['patient_id']}", "clinic_id": c, "version": a.get("version", 1),
                "migrated_from": a["PK"]})
    for s in legacy_slots:
        c = appt_clinic.get(s.get("appt_id", ""), "")
        if not c:
            skipped["slot of skipped appointment"] += 1
            continue
        add(s, {**s, "PK": f"CLINIC#{c}#{s['PK']}", "migrated_from": s["PK"]})

    member_fixes = []
    for m in members:
        want = f"CLINIC#{m['clinic_id']}#STAFF"
        if m.get("GSI1PK") != want or "status" not in m:
            u = users.get(m["user_id"], {})
            member_fixes.append({**m, "GSI1PK": want, "GSI1SK": m["user_id"], "status": m.get("status", "active"),
                                 "email": m.get("email") or u.get("email", ""),
                                 "full_name": m.get("full_name") or u.get("full_name", "")})

    per_clinic = defaultdict(Counter)
    for _old, new in plan:
        per_clinic[new["PK"].split("#")[1]][new.get("type", "?")] += 1
    print("\nWhat goes where:")
    for c, counts in per_clinic.items():
        owner = next((u["email"] for u in users.values() if clinic_of_user.get(u["id"], u["id"]) == c), "?")
        print(f"  clinic {c} ({owner}): " + ", ".join(f"{n} {t}" for t, n in sorted(counts.items())))
    print(f"  memberships to update: {len(member_fixes)}")
    for reason, n in skipped.items():
        print(f"  skipped {n}: {reason}")

    if not args.apply:
        print("\nDry run only. Add --apply to copy. Nothing was written.")
        return

    with table.batch_writer() as batch:
        for _, new in plan:
            batch.put_item(Item=new)
        for m in member_fixes:
            batch.put_item(Item=m)
    for old, new in plan:
        table.update_item(Key={"PK": old["PK"], "SK": old["SK"]}, UpdateExpression="SET migrated_to = :n",
                          ConditionExpression=Attr("PK").exists(), ExpressionAttributeValues={":n": new["PK"]})
    print(f"\nCopied {len(plan)} items and updated {len(member_fixes)} memberships. Old items kept (marked migrated_to).")


if __name__ == "__main__":
    main()
