# PDF and Invoice Design

More > **PDF and Invoice Design** in the app at `/app/`. The owner and admins change how the clinic's four documents look
(treatment plan, appointment plan, invoice, receipt). Everyone in the clinic prints with these designs, can preview them, and
manages their own signature. No new service and no new cost: designs are small records in the same table.

## How it fits together

| Part | Where |
| --- | --- |
| What a design can hold, and the limits of every value | `backend/app/documents/model.py` |
| The sections of each document, their options, and which can't be hidden | `bills.py`, `plans.py` (`@section`), list in `catalog.py` |
| Page, fonts, columns, boxes, tables, page breaks | `engine.py`, `header.py` |
| Placeholders such as `{{patient_name}}` | `fields.py` |
| Fixed words in English, Hindi and Marathi | `words.py` |
| The ready-made designs | `templates.py` |
| Saved designs, history, branding, stamp, signatures, exercise pictures | `store.py` (partition `CLINIC#<id>#DOCS`) |
| API | `backend/app/routes/documents.py` (`/api/documents`) |
| The page | `frontend/js/doc-designer.js`, `frontend/css/designer.css` |

The page is drawn from what `GET /api/documents` lists. A new section needs one `@section` function; a new kind of document needs
an entry in `KINDS`, its sections, sample records in `sample.py` and its letter in `fields.py`.

## Rules

- The preview is the PDF itself (`POST /api/documents/{kind}/preview`), made from sample records and marked SAMPLE.
- Only the design is saved, never a PDF. A change applies to every PDF made after it, also when an older bill is printed again.
- Numbers, dates, amounts, tax, the patient, safety advice and similar are always printed. Amounts come from Billing and are
  never worked out here. A tax invoice keeps the title the law gives it.
- Ready-made designs never change. Changing one saves an own design. *Reset to Standard* deletes nothing.
- Up to 20 own designs per document; the last 30 earlier versions are kept.
- A signature can be seen and changed only by the person it belongs to. It is printed on plans that person approved; the
  owner can also allow it on bills.
- A letterpad is used on upright A4 and A5 paper. On other paper the standard letterhead is printed, and the page says so.
- Text that people wrote (diagnosis, notes, exercise steps) and the total in words are not translated.
