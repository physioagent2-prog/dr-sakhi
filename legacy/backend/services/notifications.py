
import os
import smtplib
import logging
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from abc import ABC, abstractmethod

logger = logging.getLogger(__name__)


class NotificationService(ABC):
    @abstractmethod
    async def send_reminder(self, to: str, message: str):
        pass

    @abstractmethod
    async def send_confirmation(self, to: str, data: dict):
        pass


class WhatsAppService(NotificationService):
    async def send_reminder(self, to: str, message: str):
        logger.info(f"WHATSAPP: Sending reminder to {to}: {message}")
        return {"status": "success", "provider": "placeholder"}

    async def send_confirmation(self, to: str, data: dict):
        logger.info(f"WHATSAPP: Sending confirmation to {to}")
        return {"status": "success"}


class EmailService(NotificationService):
    async def send_reminder(self, to: str, message: str):
        logger.info(f"EMAIL: Sending reminder to {to}: {message}")
        return {"status": "success", "provider": "placeholder"}

    async def send_confirmation(self, to: str, data: dict):
        logger.info(f"EMAIL: Sending confirmation to {to}")
        return {"status": "success"}

    def send_account_created_email(self, to_email: str, full_name: str, clinic_name: str) -> bool:
        smtp_email = os.getenv("SMTP_EMAIL", "").strip()
        smtp_password = os.getenv("SMTP_APP_PASSWORD", "").strip()

        if not smtp_email or not smtp_password:
            logger.warning(f"[LOCAL TEST] SMTP credentials not set. Would send Welcome Email to {to_email}")
            return True

        subject = "Welcome to Move Better Physio — Account Successfully Created!"
        html_body = f"""
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: auto; padding: 28px; border-radius: 14px; border: 1px solid #e2e8f0; background: #ffffff;">
            <h2 style="color: #0f2942; margin-bottom: 8px;">Account Successfully Created!</h2>
            <p style="color: #334155; font-size: 15px;">Hello <strong>{full_name}</strong>,</p>
            <p style="color: #334155; font-size: 15px; line-height: 1.6;">
                Your email has been verified and your practitioner account for 
                <strong>{clinic_name or 'Move Better Physiotherapy Clinic'}</strong> is now active.
            </p>
            <div style="background: #f0f9ff; border-left: 4px solid #0284c7; padding: 12px 16px; margin: 18px 0; border-radius: 6px;">
                <p style="margin: 0; color: #0369a1; font-size: 14px;">
                    <strong>Clinic:</strong> {clinic_name or 'N/A'}<br/>
                    <strong>Registered Email:</strong> {to_email}
                </p>
            </div>
            <p style="color: #64748b; font-size: 13px;">Move Better. Live Better.</p>
        </div>
        """

        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = f"Move Better Physio <{smtp_email}>"
        msg["To"] = to_email
        msg.attach(MIMEText(html_body, "html"))

        try:
            with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
                server.login(smtp_email, smtp_password)
                server.sendmail(smtp_email, to_email, msg.as_string())
            logger.info(f"Welcome email sent successfully to {to_email}")
            return True
        except Exception as e:
            logger.error(f"Failed to send welcome email to {to_email}: {e}")
            return False


whatsapp = WhatsAppService()
email = EmailService()

def send_password_reset_email(self, to_email: str, reset_link: str) -> bool:
    smtp_email = os.getenv("SMTP_EMAIL", "").strip()
    smtp_password = os.getenv("SMTP_APP_PASSWORD", "").strip()
    if not smtp_email or not smtp_password:
        logger.warning(f"[LOCAL TEST] Reset link for {to_email}: {reset_link}")
        return True

    subject = "DoctorSakhi — Reset Your Password"
    html_body = f"""
    <div style="font-family: Arial, sans-serif; padding: 24px; max-width: 480px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0f2942;">Password Reset Request</h2>
        <p>Click the button below to reset your password for <strong>{to_email}</strong>:</p>
        <a href="{reset_link}" style="display: inline-block; background: #0284c7; color: #fff; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: bold;">Reset Password</a>
        <p style="color: #64748b; font-size: 12px; margin-top: 16px;">If you did not request this, ignore this email.</p>
    </div>
    """
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"DoctorSakhi <{smtp_email}>"
    msg["To"] = to_email
    msg.attach(MIMEText(html_body, "html"))
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as server:
            server.login(smtp_email, smtp_password)
            server.sendmail(smtp_email, to_email, msg.as_string())
        return True
    except Exception as e:
        logger.error(f"Reset email failed: {e}")
        return False