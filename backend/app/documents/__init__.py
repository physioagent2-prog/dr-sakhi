"""The clinic's document designs: More > PDF and Invoice Design.

    model.py       what a design is: page, look, table, watermark and sections, with every limit
    catalog.py     the sections of each document, what each can show and which can never be hidden
    templates.py   the ready-made templates
    fields.py      the placeholders ({{patient_name}}) and where their values come from
    words.py       the fixed words of the documents in English, Hindi and Marathi, dates and times
    engine.py      the page: fonts, header, footer, boxes, tables, page breaks (fpdf2, free)
    sections.py    draws each section from the saved records, and makes the PDF
    store.py       designs, branding, history, signatures and exercise pictures in DynamoDB
    sample.py      made-up records for the preview

The preview in the app is the PDF itself, made by the same code as the real document, so they can't differ."""
