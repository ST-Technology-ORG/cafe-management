import nodemailer from 'nodemailer';

interface Mail {
    to: string;
    subject: string;
    text: string;
    html: string;
}

/** Kept as an object so the tests can swap `send`. */
export const mailer = {
    isConfigured: () => Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),

    async send(mail: Mail) {
        const port = Number(process.env.SMTP_PORT || 465);
        const transport = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            requireTLS: true,
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
            connectionTimeout: 15_000,
            greetingTimeout: 15_000,
            socketTimeout: 30_000,
        });
        await transport.sendMail({ from: process.env.MAIL_FROM || { name: 'Cafe Management', address: process.env.SMTP_USER! }, ...mail });
    },
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** The same words as plain text and as a simple page, with an optional button. */
export const composeMail = (paragraphs: string[], button?: { label: string; url: string }) => {
    const [first, ...rest] = paragraphs;
    const p = (text: string) => `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
    const link = button
        ? `<p style="margin:0 0 16px"><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#1f2937;color:#ffffff;text-decoration:none;font-weight:bold">${escapeHtml(button.label)}</a></p>`
        : '';
    return {
        text: [first, ...(button ? [`${button.label}: ${button.url}`] : []), ...rest].join('\n\n'),
        html: `<div style="max-width:480px;margin:0 auto;padding:24px;font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2937">${p(first)}${link}${rest.map(p).join('')}</div>`,
    };
};
