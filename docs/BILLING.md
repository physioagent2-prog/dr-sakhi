# Billing, invoices and invoice emails

Billing is in the app at `/app/` → **Billing**, on a completed session (**Create invoice**) and in the patient panel.
The Android app shows the same screens and needs no new version.

## 1. Before a clinic's first invoice

An owner or admin opens **Billing → Settings** and fills in:

1. **GST**: not registered, registered (regular) or composition. There is no default: the clinic must choose.
2. GSTIN, state, invoice, receipt and credit note prefixes, first number, payment terms, UPI/bank details, signatory. The logo and letterpad come from the clinic details page.
3. **Prices**: each service or extra charge with its rate, SAC/HSN and tax treatment.

The app never decides what is taxable. It shows a hint (treatment by a clinic is usually exempt, SAC 999314; wellness and
fitness services and goods are usually taxable), and every rate is typed by the clinic. **Have your accountant confirm
the settings, tax treatment and a sample invoice before real use.**

## 2. How it works

| Step | What happens |
|---|---|
| Draft | Pick completed sessions and charges, edit, preview the PDF. No number yet. A draft can be deleted. |
| Generate invoice | Gets the next number (`INV/26-27/0001`, new series each April) and is frozen. A session can be on one live invoice only. |
| Send invoice email | Only when a person presses it and confirms the address. Nothing is ever emailed automatically. |
| Record payment | Money already received, full or part. Each payment gets its own receipt. The app takes no payments itself. |
| Correct | An issued invoice can't be edited. Cancel it (this makes a credit note) and make a corrected copy. |
| Reverse a payment | Keeps the original entry, adds who, when and why. |

**Standard fees.** Billing → Prices → **Clinic fees** holds the assessment fee, the session fee and the yearly family plan
(`backend/app/billing/family.py`). Move Better starts with ₹200, ₹1,000 and ₹12,000; another clinic starts with none. Adding
a visit to an invoice fills in its fee; a session fee agreed in an approved treatment plan goes before the standard one.

**Yearly family plan.** One line on an invoice. Generating that invoice starts 12 months for the buyer; family members (other
registered patients) are added on the buyer's billing page. A covered visit is billed with a full discount, so the invoice
shows what it was worth. It covers assessments and all sessions; Prices can limit new plans to assessments. This is fixed when a plan is
sold. A renewal starts the day after the old plan ends; cancelling the invoice ends the plan.

**Google review.** The link in Billing → Settings → **Google review** is printed with its QR code at the end of every PDF
(billing and treatment) and added to every invoice email. Empty = nothing is added.

- Amounts are whole paise and rates are basis points, so there are no floating-point rounding errors.
- CGST + SGST or IGST follows from the clinic's state and the place of supply.
- Numbers, balances and payments change in DynamoDB transactions: two people can't get the same number or overpay an invoice.
- Every request carries a `request_id`; sending it again returns the first result and doesn't create a second one.
- A payment that looks like a repeat (same reference, or same amount and method on the same day) asks before saving.
- Every step is in the invoice's History and the clinic audit log.

| Role | Draft, issue, payments, email, PDF | Settings, prices, cancel, reverse |
|---|---|---|
| owner, admin | yes | yes |
| doctor, staff | yes | no |

**Database:** no migration. New item types live in the existing table under `CLINIC#<id>…` keys, so the per-clinic IAM
role already covers them. PDFs that were emailed are stored in the table exactly as sent; other PDFs are made on request
from the frozen invoice. No S3 bucket, so there are no file links that could leak. The app has no billing data to
delete automatically: keep records as long as your accountant asks.

**Online payment (Razorpay etc.):** not connected. `backend/app/billing/gateway.py` holds the interface a provider would
implement. Until one is configured the app offers no online payment.

## 3. Turn on invoice emails (Amazon SES)

Until this is done everything else works, and the app says that email is not set up.

1. **Choose the sender.** Best is an address at a domain you own, such as `billing@yourclinic.in`. A Gmail address can be
   verified too, but its emails often land in spam, because Gmail doesn't allow Amazon to send for it.
2. In `infra/envs/test/terraform.tfvars` (later the same in `prod`):

   ```hcl
   ses_from_email = "billing@yourclinic.in"
   ses_domain     = "yourclinic.in"   # leave out to verify only the single address
   ```

   In `prod` also set `ses_create_identity = false` if `test` already created the same sender.
3. Build and `terraform apply` as in [infra/README.md](../infra/README.md). The AWS user running it also needs to manage SES and SNS.
4. **Verify the sender.** Single address: press the link in the email from AWS. Domain: run
   `terraform output ses_dns_records` and add the 3 CNAME records where the domain's DNS is managed. For a domain, add a DMARC
   record as well: TXT `_dmarc` = `v=DMARC1; p=none`.
5. **Test in the sandbox.** A new SES account only delivers to verified addresses, at most 200 a day. Verify your own
   address (SES console → Identities → Create identity), put it on a test patient and send an invoice.
6. **Ask for production access:** SES console, region **Asia Pacific (Sydney)** → Account dashboard → Request production
   access. Type: *Transactional*. Example text: "We are a physiotherapy clinic. We email invoices and payment receipts
   to our own patients, one at a time, when staff press Send. Addresses are given by patients at registration.
   Bounces and complaints are recorded through SNS and bounced addresses are not retried." AWS usually answers within a day or so.
   Until it is approved the app shows that SES is in test mode.

If AWS offers a plan or an add-on (Pro, Enterprise, Virtual Deliverability Manager, dedicated IPs), don't pick it: they have
monthly fees and aren't needed.

### Settings

| Terraform | Environment variable | Meaning |
|---|---|---|
| `ses_from_email` | `SES_FROM_EMAIL` | Sender. Empty = email off |
| — | `SES_REGION` | Empty = `AWS_REGION` |
| — (created) | `SES_CONFIGURATION_SET` | Reports delivery and bounces back to the app |
| `ses_clinic_senders` (module) | `SES_CLINIC_SENDERS` | JSON, a verified sender of its own for a clinic id |
| `email_daily_per_clinic` (module) | `EMAIL_DAILY_PER_CLINIC` | Default 50 |
| `email_daily_limit` (module) | `EMAIL_DAILY_LIMIT` | Default 200 for all clinics together |

There are no keys or passwords: the Lambda's IAM role may send only from the configured addresses. That is why AWS Secrets
Manager (USD 0.40 a month per secret) is not used.

### Email status

| Shown | Meaning |
|---|---|
| Sent | SES accepted it |
| Delivered / Delayed | Reported by the patient's mail server |
| Bounced / Marked as spam | Check the address or ask the patient |
| Failed | Nothing was sent. The reason is shown, and **Try again** sends it |
| Unconfirmed | The connection broke. It may have gone out, so ask the patient before sending again |

## 4. What it costs

| Item | Cost |
|---|---|
| Billing, PDFs, storage | Free: runs in the existing Lambda and table |
| Amazon SES | About USD 0.10 to 0.16 per 1,000 emails, plus USD 0.12 per GB of attachments. No free tier to rely on |
| SNS delivery reports | Expected to stay in the free allowance |

A clinic sending 200 invoices a month pays roughly 3 US cents. Prices checked December 2026; see
[aws.amazon.com/ses/pricing](https://aws.amazon.com/ses/pricing/).

## 5. Limits to know

- PDFs print English, ₹, Hindi and Gujarati. Other scripts are not included yet.
- It doesn't create e-invoices (IRN/QR), GST returns or TDS entries.
- Patients registered before this version have no email address until someone adds it in the patient panel.
