// Moderator alerts: Slack/Discord webhook and/or email. Never includes story content.
const log = (msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

export async function createNotifier(cfg) {
  let mailer = null;
  if (cfg.smtpUrl && cfg.alertEmailTo) {
    const { default: nodemailer } = await import('nodemailer');
    mailer = nodemailer.createTransport(cfg.smtpUrl);
  }
  const channels = [cfg.notifyWebhook && 'webhook', mailer && 'email'].filter(Boolean);

  // { subject, text, urgent }
  async function send({ subject, text, urgent = false }) {
    const line = `${urgent ? '[URGENT] ' : ''}${subject}`;
    const jobs = [];
    if (cfg.notifyWebhook) {
      const body = `${urgent ? ':rotating_light: *URGENT* ' : ''}${subject}\n${text}`;
      jobs.push(
        fetch(cfg.notifyWebhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: body, content: body }), signal: AbortSignal.timeout(5000) })
          .then((r) => { if (!r.ok) throw new Error(`webhook HTTP ${r.status}`); }),
      );
    }
    if (mailer) {
      jobs.push(mailer.sendMail({
        from: cfg.alertEmailFrom || cfg.alertEmailTo,
        to: cfg.alertEmailTo,
        subject: `${line} — ${cfg.brandName}`,
        text,
        headers: urgent ? { 'X-Priority': '1 (Highest)', Importance: 'high' } : {},
        priority: urgent ? 'high' : 'normal',
      }));
    }
    const results = await Promise.allSettled(jobs);
    for (const r of results) if (r.status === 'rejected') log('alert failed', { err: r.reason?.message });
    if (!jobs.length && urgent) log('URGENT alert not delivered: no NOTIFY_WEBHOOK_URL or SMTP_URL configured', { subject });
    return results.some((r) => r.status === 'fulfilled');
  }
  return { send, channels };
}
