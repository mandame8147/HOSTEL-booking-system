const nodemailer = require('nodemailer');
const db = require('../db/connection');

let mailTransport;
function getMailTransport() {
  if (!mailTransport) {
    mailTransport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined
    });
  }
  return mailTransport;
}

async function sendSms(phone, message) {
  if (!process.env.AFRICASTALKING_USERNAME || !process.env.AFRICASTALKING_API_KEY) return false;
  const body = new URLSearchParams({
    username: process.env.AFRICASTALKING_USERNAME,
    to: phone,
    message
  });
  const response = await fetch('https://api.africastalking.com/version1/messaging', {
    method: 'POST',
    headers: {
      apiKey: process.env.AFRICASTALKING_API_KEY,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  });
  if (!response.ok) throw new Error(`SMS provider returned HTTP ${response.status}`);
  return true;
}

async function notifyBookingUsers(studentId, eventType, message) {
  const recipients = db.prepare(`
    SELECT id, email, phone FROM users
    WHERE id = ? OR (role = 'sponsor' AND linked_student_id = ?)
  `).all(studentId, studentId);
  const hasEmail = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);

  for (const recipient of recipients) {
    const channels = [{ channel: 'email', destination: recipient.email, enabled: hasEmail }];
    if (recipient.phone) channels.push({ channel: 'sms', destination: recipient.phone, enabled: true });
    for (const channel of channels) {
      let status = 'logged';
      try {
        if (channel.enabled && channel.channel === 'email') {
          await getMailTransport().sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: channel.destination,
            subject: `MUST Hostel Booking: ${eventType}`,
            text: message
          });
          status = 'sent';
        } else if (channel.enabled && channel.channel === 'sms') {
          status = await sendSms(channel.destination, message) ? 'sent' : 'logged';
        } else {
          console.info(`[demo notification] ${channel.channel} to ${channel.destination}: ${message}`);
        }
      } catch (error) {
        status = 'failed';
        console.error(`Notification ${channel.channel} failed: ${error.message}`);
      }
      db.prepare(`
        INSERT INTO notifications (user_id, channel, event_type, recipient, message, status)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(recipient.id, channel.channel, eventType, channel.destination, message, status);
    }
  }
}

module.exports = { notifyBookingUsers };
