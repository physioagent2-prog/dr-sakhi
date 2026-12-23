"""Billing: price list, invoices, payments, PDF documents and invoice emails (routes in app/routes/billing.py).

calc.py    money and GST arithmetic, whole paise only      gst.py    states, GSTIN check, document titles
models.py  request bodies                                  store.py  DynamoDB items and transactions
service.py the workflow (draft -> issued -> cancelled)     pdf.py    invoice, receipt and credit note PDFs
mailer.py  Amazon SES sending and delivery events          gateway.py what an online payment gateway must provide
"""
