"""The fixed words of the documents in English, Hindi and Marathi, and dates and times. What the doctor or the front desk typed is
printed as it was typed. Numbers stay 0-9, as on Indian bills."""

from datetime import date
from typing import Optional

LANGUAGES = ("en", "hi", "mr")
DAYS = {
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
    "hi": ("सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"),
    "mr": ("सोमवार", "मंगळवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार", "रविवार"),
}
MONTHS = {
    "en": ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"),
    "hi": ("जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"),
    "mr": ("जानेवारी", "फेब्रुवारी", "मार्च", "एप्रिल", "मे", "जून", "जुलै", "ऑगस्ट", "सप्टेंबर", "ऑक्टोबर", "नोव्हेंबर", "डिसेंबर"),
}

SAY = {
    # both
    "Page": ("पृष्ठ", "पृष्ठ"),
    "Contact no": ("संपर्क नंबर", "संपर्क क्रमांक"),
    "Phone": ("फ़ोन", "फोन"),
    "Email": ("ईमेल", "ईमेल"),
    "Reg. no.": ("पंजीकरण सं.", "नोंदणी क्र."),
    "Patient": ("मरीज़", "रुग्ण"),
    "Patient ID": ("मरीज़ आईडी", "रुग्ण आयडी"),
    "Doctor": ("डॉक्टर", "डॉक्टर"),
    "Treating staff": ("उपचार करने वाले", "उपचार करणारे"),
    "Date": ("तारीख", "तारीख"),
    "Day": ("दिन", "वार"),
    "Time": ("समय", "वेळ"),
    "Status": ("स्थिति", "स्थिती"),
    "Notes": ("टिप्पणी", "टीप"),
    "Note": ("टिप्पणी", "टीप"),
    "For": ("कृते", "करिता"),
    "Rate us on Google": ("Google पर हमें रेटिंग दें", "Google वर आम्हाला रेटिंग द्या"),
    "Your feedback helps us and other patients. Scan the code with your phone camera, or open:": (
        "आपकी राय हमारी और दूसरे मरीज़ों की मदद करती है। फ़ोन के कैमरे से कोड स्कैन करें, या खोलें:",
        "तुमचा अभिप्राय आम्हाला आणि इतर रुग्णांना मदत करतो. फोनच्या कॅमेऱ्याने कोड स्कॅन करा, किंवा उघडा:",
    ),
    "DRAFT": ("मसौदा", "मसुदा"),
    "CANCELLED": ("रद्द", "रद्द"),
    "REVERSED": ("वापस लिया गया", "रद्द केले"),
    # bills
    "Invoice": ("बिल", "बिल"),
    "Tax invoice": ("टैक्स इनवॉइस", "कर बीजक"),
    "Bill of supply": ("आपूर्ति बिल", "पुरवठा बिल"),
    "Payment receipt": ("भुगतान रसीद", "पैसे मिळाल्याची पावती"),
    "Credit note": ("क्रेडिट नोट", "क्रेडिट नोट"),
    "PAID": ("भुगतान हो गया", "पैसे मिळाले"),
    "PARTIALLY PAID": ("आंशिक भुगतान", "अंशतः पैसे मिळाले"),
    "UNPAID": ("भुगतान बाकी", "पैसे बाकी"),
    "Draft - not yet issued": ("मसौदा - अभी जारी नहीं", "मसुदा - अजून दिलेले नाही"),
    "On issue": ("जारी होने पर", "दिल्यावर"),
    "Bill to": ("बिल प्राप्तकर्ता", "बिल कोणाला"),
    "Received from": ("से प्राप्त", "यांच्याकडून मिळाले"),
    "Issued to": ("जिन्हें जारी किया", "कोणाला दिले"),
    "Invoice date": ("बिल की तारीख", "बिलाची तारीख"),
    "Due date": ("भुगतान की अंतिम तारीख", "पैसे देण्याची अंतिम तारीख"),
    "Place of supply": ("आपूर्ति का स्थान", "पुरवठ्याचे ठिकाण"),
    "Reverse charge": ("रिवर्स चार्ज", "रिव्हर्स चार्ज"),
    "No": ("नहीं", "नाही"),
    "Replaces": ("इसके बदले", "याच्या बदली"),
    "cancelled": ("रद्द", "रद्द"),
    "Cancelled": ("रद्द", "रद्द"),
    "Receipt date": ("रसीद की तारीख", "पावतीची तारीख"),
    "Payment date": ("भुगतान की तारीख", "पैसे दिल्याची तारीख"),
    "Against invoice": ("बिल संख्या", "बिल क्रमांक"),
    "Credit note date": ("क्रेडिट नोट की तारीख", "क्रेडिट नोटची तारीख"),
    "Description": ("विवरण", "तपशील"),
    "Qty": ("संख्या", "संख्या"),
    "Rate": ("दर", "दर"),
    "Discount": ("छूट", "सवलत"),
    "Value": ("मूल्य", "मूल्य"),
    "Amount": ("राशि", "रक्कम"),
    "Exempt": ("कर मुक्त", "करमुक्त"),
    "Nil rated": ("शून्य दर", "शून्य दर"),
    "Invoice total in words": ("कुल राशि शब्दों में", "एकूण रक्कम अक्षरी"),
    "Amount in words": ("राशि शब्दों में", "रक्कम अक्षरी"),
    "How to pay": ("भुगतान कैसे करें", "पैसे कसे द्यावेत"),
    "Scan to pay with any UPI app": ("किसी भी UPI ऐप से स्कैन करके भुगतान करें", "कोणत्याही UPI ॲपने स्कॅन करून पैसे द्या"),
    "Subtotal": ("उप-योग", "उपएकूण"),
    "Value after discount": ("छूट के बाद मूल्य", "सवलतीनंतरचे मूल्य"),
    "Round off": ("पूर्णांकन", "पूर्णांकन"),
    "Invoice total": ("बिल का कुल योग", "बिलाची एकूण रक्कम"),
    "Amount paid": ("भुगतान की गई राशि", "दिलेली रक्कम"),
    "Balance on this invoice": ("इस बिल पर बाकी", "या बिलावरील बाकी"),
    "Earlier unpaid invoices": ("पिछले बिलों का बकाया", "आधीच्या बिलांची बाकी"),
    "Total payable": ("कुल देय राशि", "एकूण देय रक्कम"),
    "Amount credited": ("जमा की गई राशि", "जमा केलेली रक्कम"),
    "GST summary": ("GST सारांश", "GST सारांश"),
    "Taxable value": ("कर योग्य मूल्य", "करपात्र मूल्य"),
    "Total tax": ("कुल कर", "एकूण कर"),
    "Payments received": ("प्राप्त भुगतान", "मिळालेले पैसे"),
    "Receipt": ("रसीद", "पावती"),
    "Method": ("तरीका", "पद्धत"),
    "Reference": ("संदर्भ", "संदर्भ"),
    "Reason": ("कारण", "कारण"),
    "Terms and conditions": ("नियम और शर्तें", "अटी व शर्ती"),
    "Amount received": ("प्राप्त राशि", "मिळालेली रक्कम"),
    "Details": ("विवरण", "तपशील"),
    "Payment method": ("भुगतान का तरीका", "पैसे देण्याची पद्धत"),
    "Transaction reference": ("लेन-देन संदर्भ", "व्यवहार संदर्भ"),
    "Balance after this payment": ("इस भुगतान के बाद बाकी", "या पैशांनंतरची बाकी"),
    "Received by": ("प्राप्तकर्ता", "कोणी घेतले"),
    "Reversed": ("वापस लिया गया", "रद्द केले"),
    "Cash": ("नकद", "रोख"),
    "UPI": ("UPI", "UPI"),
    "Card": ("कार्ड", "कार्ड"),
    "Bank transfer": ("बैंक ट्रांसफ़र", "बँक ट्रान्सफर"),
    "Cheque": ("चेक", "धनादेश"),
    "Other": ("अन्य", "इतर"),
    "authorised signatory": ("अधिकृत हस्ताक्षरकर्ता", "अधिकृत स्वाक्षरीकर्ता"),
    "Authorised signatory": ("अधिकृत हस्ताक्षरकर्ता", "अधिकृत स्वाक्षरीकर्ता"),
    # treatment plan
    "Physiotherapy Treatment Plan": ("फिजियोथेरेपी उपचार योजना", "फिजिओथेरपी उपचार योजना"),
    "Age": ("उम्र", "वय"),
    "Gender": ("लिंग", "लिंग"),
    "Male": ("पुरुष", "पुरुष"),
    "Female": ("महिला", "स्त्री"),
    "year": ("वर्ष", "वर्ष"),
    "years": ("वर्ष", "वर्षे"),
    "week": ("सप्ताह", "आठवडा"),
    "weeks": ("सप्ताह", "आठवडे"),
    "minute": ("मिनट", "मिनिट"),
    "minutes": ("मिनट", "मिनिटे"),
    "Assessment date": ("जाँच की तारीख", "तपासणीची तारीख"),
    "Plan date": ("योजना की तारीख", "योजनेची तारीख"),
    "Clinical summary": ("जाँच का सारांश", "तपासणीचा सारांश"),
    "Goals": ("लक्ष्य", "उद्दिष्टे"),
    "Short-term": ("कम समय के लक्ष्य", "अल्पकालीन"),
    "Long-term": ("लंबे समय के लक्ष्य", "दीर्घकालीन"),
    "Recommended treatment": ("सुझाया गया उपचार", "सुचवलेले उपचार"),
    "Duration": ("अवधि", "कालावधी"),
    "Sessions per week": ("प्रति सप्ताह सत्र", "दर आठवड्याची सत्रे"),
    "Total sessions": ("कुल सत्र", "एकूण सत्रे"),
    "Session length": ("सत्र की अवधि", "सत्राचा वेळ"),
    "How we measure progress": ("प्रगति कैसे मापी जाती है", "प्रगती कशी मोजली जाते"),
    "Phases": ("चरण", "टप्पे"),
    "Phase": ("चरण", "टप्पा"),
    "When": ("कब", "केव्हा"),
    "Move on when": ("अगले चरण में कब जाएँ", "पुढच्या टप्प्यात केव्हा जावे"),
    "Exercises in the clinic": ("क्लिनिक में व्यायाम", "क्लिनिकमधील व्यायाम"),
    "Home programme": ("घर पर व्यायाम", "घरी करायचे व्यायाम"),
    "Exercise": ("व्यायाम", "व्यायाम"),
    "Dose": ("मात्रा", "प्रमाण"),
    "How often": ("कितनी बार", "किती वेळा"),
    "How long": ("कितने समय तक", "किती दिवस"),
    "Rest": ("आराम", "विश्रांती"),
    "Equipment": ("उपकरण", "साहित्य"),
    "Take care": ("सावधानी", "काळजी घ्या"),
    "Easier": ("आसान", "सोपे"),
    "Harder": ("कठिन", "अवघड"),
    "Scan for the video": ("वीडियो के लिए स्कैन करें", "व्हिडिओसाठी स्कॅन करा"),
    "Safety": ("सुरक्षा", "सुरक्षितता"),
    "Stop and call the clinic if": ("रुकें और क्लिनिक को फ़ोन करें यदि", "थांबा आणि क्लिनिकला फोन करा, जर"),
    "Precautions": ("सावधानियाँ", "घ्यायची काळजी"),
    "Preventing falls": ("गिरने से बचाव", "पडणे टाळण्यासाठी"),
    "Pain": ("दर्द", "वेदना"),
    "Notes from your physiotherapist": ("आपके फिजियोथेरेपिस्ट की टिप्पणी", "तुमच्या फिजिओथेरपिस्टची टीप"),
    "Please note": ("कृपया ध्यान दें", "कृपया लक्षात घ्या"),
    "This plan was made for you after your assessment. Do not share it with others. Stop and call the clinic if you feel worse.": (
        "यह योजना आपकी जाँच के बाद केवल आपके लिए बनाई गई है। इसे दूसरों को न दें। तकलीफ़ बढ़े तो रुकें और क्लिनिक को फ़ोन करें।",
        "ही योजना तुमच्या तपासणीनंतर फक्त तुमच्यासाठी बनवली आहे. ती इतरांना देऊ नका. त्रास वाढल्यास थांबा आणि क्लिनिकला फोन करा.",
    ),
    "Approved on": ("स्वीकृत:", "मंजूर:"),
    "The plan was explained to me and I agree with it.": (
        "मुझे यह योजना समझाई गई है और मैं इससे सहमत हूँ।",
        "मला ही योजना समजावून सांगितली आहे आणि ती मला मान्य आहे.",
    ),
    "Signature of the patient": ("मरीज़ के हस्ताक्षर", "रुग्णाची स्वाक्षरी"),
    # appointment plan
    "Appointment Plan": ("अपॉइंटमेंट योजना", "अपॉइंटमेंट योजना"),
    "Treatment": ("उपचार", "उपचार"),
    "Appointments": ("अपॉइंटमेंट", "अपॉइंटमेंट"),
    "Session": ("सत्र", "सत्र"),
    "With": ("किसके साथ", "कोणासोबत"),
    "Fee per session": ("प्रति सत्र शुल्क", "प्रति सत्र शुल्क"),
    "Estimated total": ("अनुमानित कुल", "अंदाजे एकूण"),
    "The total is an estimate for the planned sessions. It is not a bill or a receipt.": (
        "यह कुल राशि नियोजित सत्रों का अनुमान है। यह बिल या रसीद नहीं है।",
        "ही एकूण रक्कम ठरवलेल्या सत्रांचा अंदाज आहे. हे बिल किंवा पावती नाही.",
    ),
    "To be decided": ("तय होना बाकी", "ठरायचे आहे"),
    "Scheduled": ("तय", "ठरलेली"),
    "Pending": ("बाकी", "बाकी"),
    "Completed": ("पूरा हुआ", "पूर्ण"),
    "Please remember": ("कृपया याद रखें", "कृपया लक्षात ठेवा"),
    "To change an appointment, call": ("अपॉइंटमेंट बदलने के लिए फ़ोन करें:", "अपॉइंटमेंट बदलण्यासाठी फोन करा:"),
    "Scan to save your next appointment": ("अगला अपॉइंटमेंट सहेजने के लिए स्कैन करें", "पुढची अपॉइंटमेंट जतन करण्यासाठी स्कॅन करा"),
}


def say(text: str, language: str) -> str:
    if language == "en" or text not in SAY:
        return text
    return SAY[text][LANGUAGES.index(language) - 1]


def sample(language: str) -> str:
    """Letters of the language, so that its font is embedded."""
    return "" if language == "en" else MONTHS[language][0]


def day(value: str, style: str, language: str) -> str:
    d = date.fromisoformat(value[:10])
    if style == "slash":
        return d.strftime("%d/%m/%Y")
    if style == "dash":
        return d.strftime("%d-%m-%Y")
    month = MONTHS[language][d.month - 1]
    if style == "long":
        return f"{d.day} {month} {d.year}"
    return f"{d.day:02d} {month[:3] if language == 'en' else month} {d.year}"


def weekday(d: Optional[date], language: str) -> str:
    return DAYS[language][d.weekday()] if d else ""


def clock(value: str, style: str) -> str:
    """ "16:30" -> "4:30 PM" """
    h, m = int(value[:2]), value[3:5]
    return f"{h:02d}:{m}" if style == "24" else f"{h % 12 or 12}:{m} {'PM' if h >= 12 else 'AM'}"
