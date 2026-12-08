/**
 * Email & SMS Service Abstraction
 * Extensible provider interface for Indian SMS/Email notification delivery.
 */
export interface SendEmailOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export class EmailService {
  static async sendEmail(options: SendEmailOptions): Promise<boolean> {
    // In production, integrate with SendGrid, AWS SES, or SMTP.
    console.log(`[EmailService] Sending email to ${options.to}: ${options.subject}`);
    return true;
  }

  static async sendAdmissionAcknowledgment(
    to: string,
    applicantName: string,
    applicationNumber: string
  ): Promise<boolean> {
    const subject = `Admission Application Received - ${applicationNumber} | SDICUSASA`;
    const html = `
      <h2>Dear Parent/Guardian,</h2>
      <p>Thank you for submitting an admission application for <strong>${applicantName}</strong>.</p>
      <p>Your Application Reference Number is: <strong>${applicationNumber}</strong></p>
      <p>Our admissions committee will review your details and contact you shortly regarding the next steps.</p>
      <br/>
      <p>Regards,<br/>Admissions Office<br/>SDICUSASA Senior Secondary School</p>
    `;
    return this.sendEmail({ to, subject, html });
  }
}
