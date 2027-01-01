// Transactional email via Resend.
//
// Every send is best effort: if RESEND_API_KEY is not configured, or the API
// call fails, the calling request still succeeds. Account creation must never
// fail because an email did not go out.
//
// The exception is sendAutomationEmail at the bottom, which throws so the
// automation engine can record what happened, and distinguishes a failure
// worth retrying from one that is not.

import { PermanentError, escapeHtml, usDate, sayClocks } from './util.js';
import { unsubscribeToken } from './unsubtoken.js';

import { DEFAULT_BRAND, HEX_COLOR, readableOnWhite, paymentFormFor } from './brand.js';

const BRAND_NAVY = '#1b3a5f';
const BRAND_CORAL = '#f1705b';

// Re-exported so the modules that reach for it here keep working. It lives in
// util.js now, with the reason written next to it.
export { escapeHtml };

function appUrl(env) {
  return (env.APP_URL || 'https://tripvaratravel.com').replace(/\/$/, '');
}

/**
 * The way out, for any message a client reads.
 *
 * Every email to a client carries an unsubscribe link, whatever it is about: a
 * quote, an invoice, a payment date, a form, a reply. The link is signed, so it
 * needs no sign in and cannot be forged, and the same address goes in the
 * List-Unsubscribe header, which is what the unsubscribe button in a mail app
 * uses. The one-click header makes that button a single request to the same
 * address, which is why the page behind it asks before it does anything on a GET.
 *
 * What it stops is automatic email: offers and news, and the reminders the
 * portal sends on its own. Something an advisor sends by hand, such as a quote
 * somebody asked for, still goes, and the page says so.
 */
export async function unsubscribeParts(env, { to, agencyId, agencyName }) {
  const url = `${appUrl(env)}/u/${await unsubscribeToken(env, agencyId || null, to)}`;
  const block = `<div style="max-width:560px;margin:0 auto;padding:0 16px 28px;text-align:center;
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;
      font-size:12px;line-height:1.5;color:#6b7a8c;">${
  agencyName ? `${escapeHtml(agencyName)}<br>` : ''}Do not want emails like this?
    <a href="${escapeHtml(url)}" style="color:#6b7a8c;">Unsubscribe</a>.</div>`;
  return {
    url,
    block,
    headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

/**
 * The way out of an email a colleague gets on a schedule.
 *
 * These are switched in Settings, so that is where the link goes. The portal's name
 * stays, because a footer with nothing but a link reads as an advertisement.
 */
function settingsFooter(env, brand) {
  return `${escapeHtml((brand || DEFAULT_BRAND).name)} &middot;
    <a href="${escapeHtml(appUrl(env))}/app/settings" style="color:#5c7286;">Unsubscribe from this email</a>
    or change which emails you get, in Settings.`;
}

/** The unsubscribe block at the foot of a message, unless it already has one. */
export function withUnsubscribe(html, parts) {
  if (!parts) return html;
  if (/\/u\/[A-Za-z0-9._-]+/.test(html) && /unsubscribe/i.test(html)) return html;
  return /<\/body>/i.test(html)
    ? html.replace(/<\/body>/i, `${parts.block}</body>`)
    : `${html}${parts.block}`;
}

/**
 * `footer` replaces the portal line at the bottom.
 *
 * It exists because a message to a client is from a person, and the address at
 * the foot of it has to be that person rather than the software they file
 * their work in. That rule is about the signature and nothing else: a client
 * can sign in to the portal now, so the button in the middle of a client's
 * message may point there, and on a payment reminder it does.
 */
/**
 * The frame every message goes in.
 *
 * `brand` is optional and defaults to the portal's own, because most of these
 * are sent to advisors about the portal. The ones a client reads pass the
 * agency's, so a payment reminder from a white-labelled agency carries their
 * name and their colour rather than Trip Vara's.
 */
export function layout(env, { heading, body, cta, footer, brand }) {
  const b = brand || DEFAULT_BRAND;
  const head = readableOnWhite(b.color) ? b.color : BRAND_NAVY;
  // The wordmark is letter-spaced, which reads as a logo on a short name and
  // as a ransom note on a long one.
  const spacing = String(b.name).length > 18 ? '.06em' : '.22em';
  // The agency, and the agency's own website if one is recorded.
  //
  // This used to put the portal's address here, so a quote signed by the
  // agency ended with a link to the software it was written in. A client has
  // no reason to visit that and no account on it, and the name of the tool an
  // advisor uses is not a thing to advertise at the foot of their work. Where
  // no website is recorded the name stands on its own, which is the right
  // answer rather than a degraded one.
  //
  // The portal's own address is still where every message that is about the
  // portal sends somebody: those carry a cta button. It is only the signature
  // at the foot that stops naming it.
  const siteHref = String(b.website || '').trim();
  const siteShown = siteHref.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const site = siteHref
    ? `${escapeHtml(b.name)} &middot; <a href="${escapeHtml(siteHref)}" style="color:${head};">${
      escapeHtml(siteShown)}</a>`
    : escapeHtml(b.name);

  const button = cta
    ? `<tr><td style="padding:8px 0 24px;">
         <a href="${escapeHtml(cta.href)}"
            style="display:inline-block;background:${BRAND_CORAL};color:#fff;text-decoration:none;
                   font-weight:600;font-size:15px;padding:13px 26px;border-radius:999px;">
           ${escapeHtml(cta.label)}
         </a></td></tr>`
    : '';

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#fbf9f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf9f5;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
           style="max-width:560px;background:#ffffff;border:1px solid #e4edf5;border-radius:14px;
                  font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
      <tr><td style="background:${head};border-radius:14px 14px 0 0;padding:22px 32px;">
        ${b.logoUrl ? `<img src="${escapeHtml(b.logoUrl)}" alt="${escapeHtml(b.name)}"
             height="30" style="display:block;max-height:30px;margin-bottom:8px;border:0;"><br>` : ''}
        <span style="color:#fff;font-size:17px;font-weight:600;letter-spacing:${spacing};">${
  escapeHtml(String(b.name).toUpperCase())}</span><br>
        <span style="color:#ffffffcc;font-size:11px;letter-spacing:.06em;">${
  escapeHtml(b.tagline || '')}</span>
      </td></tr>
      <tr><td style="padding:32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr><td style="font-size:21px;font-weight:600;color:${BRAND_NAVY};padding-bottom:14px;">
            ${escapeHtml(heading)}
          </td></tr>
          <tr><td style="font-size:15px;line-height:1.6;color:#2f4459;padding-bottom:22px;">${body}</td></tr>
          ${button}
        </table>
      </td></tr>
      <tr><td style="border-top:1px solid #e4edf5;padding:18px 32px;font-size:12px;color:#5c7286;">
        ${footer || site}
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

/**
 * A plain-text version of the same message.
 *
 * An HTML-only email is one of the oldest spam signals there is: real mail
 * has carried both halves for thirty years, and a message with only one is
 * scored accordingly. Nothing is written twice here, because a second copy of
 * every template is a second copy to forget to update. The text is derived
 * from the HTML instead, so it is always in step by construction.
 *
 * Links become "label (url)" rather than disappearing: the point of the text
 * half is that somebody reading it can still act on it.
 */
export function plainText(html) {
  return String(html || '')
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    // A newline in the source is not a line break. These templates are written
    // across several lines for the sake of reading them, and HTML collapses
    // that whitespace; this did not, so a name and the grey note after it
    // arrived on separate lines in every plain-text alternative we send.
    //
    // Only whitespace that sits against a tag is collapsed. A newline in the
    // middle of running text is one somebody typed, and the note a client
    // leaves on their trip page is rendered pre-wrap precisely so those
    // survive.
    .replace(/\s*\n\s*(?=<)/g, ' ')
    .replace(/(>)\s*\n\s*/g, '$1')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_m, href, label) => {
        const words = label.replace(/<[^>]+>/g, '').trim();
        // A linkified URL is its own label, and "https://x (https://x)" reads
        // as a mistake. Anything else keeps the address in brackets after it,
        // since the text half of an email cannot be clicked.
        return words === href ? href : `${words} (${href})`;
      })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|h1|h2|h3|li|table)>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&middot;/g, '\u00b7')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function send(env, { to, subject, html, replyTo, unsubscribe }) {
  const key = env.RESEND_API_KEY;
  if (!key) {
    console.log('email skipped, RESEND_API_KEY not set:', subject, '->', to);
    return { skipped: true };
  }
  const recipients = Array.isArray(to) ? to : String(to).split(',').map((s) => s.trim()).filter(Boolean);
  if (!recipients.length) return { skipped: true };

  // A message to a client carries its way out. See unsubscribeParts.
  const parts = unsubscribe ? await unsubscribeParts(env, { to: recipients[0], ...unsubscribe }) : null;
  const finalHtml = withUnsubscribe(html, parts);

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Trip Vara <noreply@tripvaratravel.com>',
        to: recipients,
        // So hitting reply answers the person who got in touch, rather than a
        // noreply box nobody reads.
        ...(replyTo ? { reply_to: [replyTo] } : {}),
        ...(parts ? { headers: parts.headers } : {}),
        subject,
        html: finalHtml,
        text: plainText(finalHtml),
      }),
    });
    if (!res.ok) {
      console.error('resend error', res.status, await res.text().catch(() => ''));
      return { ok: false };
    }
    return { ok: true };
  } catch (e) {
    console.error('resend threw', e);
    return { ok: false };
  }
}

function fullName(user) {
  return [user.first_name, user.last_name].filter(Boolean).join(' ') || user.email;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export function sendAdvisorPendingEmail(env, user) {
  return send(env, {
    to: user.email,
    subject: 'Your Trip Vara portal request is in review',
    html: layout(env, {
      heading: 'Thanks, we have your request',
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(user.first_name || 'there')},</p>
             <p style="margin:0 0 12px;">Your request for access to the Trip Vara advisor portal has been
             received and is waiting on approval. You will get another email the moment it is active.</p>
             <p style="margin:0;">Nothing else is needed from you right now.</p>`,
    }),
  });
}

export function sendAdvisorApprovedEmail(env, user) {
  return send(env, {
    to: user.email,
    subject: 'Your Trip Vara portal access is active',
    html: layout(env, {
      heading: 'You are in',
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(user.first_name || 'there')},</p>
             <p style="margin:0;">Your advisor account is approved. Sign in to see your leads, pipeline
             and bookings in one place.</p>`,
      cta: { label: 'Sign in to the portal', href: `${appUrl(env)}/login` },
    }),
  });
}

/**
 * Somebody started a demo.
 *
 * To whoever runs the portal, and nobody else. This did not exist: a demo wrote
 * its agency and said nothing, so the first anybody heard of a prospect was the
 * one day warning, which on a seven day trial arrives six days after they
 * signed up. The one event most worth knowing about was the one event that
 * went unannounced.
 *
 * reply-to is the person who signed up, so answering is one keystroke rather
 * than a trip through the admin screen to copy an address. The same shape as
 * sendSignupNoticeEmail, for the same reason.
 */
/**
 * Somebody asking for help.
 *
 * To SUPPORT_EMAIL, which is deliberately its own address rather than
 * NOTIFY_EMAIL: a demo asking how to carry on is a sales conversation, and an
 * advisor whose payment schedule looks wrong is not, and the two want to land
 * in different places.
 *
 * reply-to is the person asking, so answering is one keystroke. The context
 * block is everything whoever answers would otherwise have to go and look up:
 * which agency, whether they are on a demo, and how long is left of it.
 */
export function sendSupportEmail(env, { name, email, agencyName, subject, message, context }) {
  const to = env.SUPPORT_EMAIL || env.NOTIFY_EMAIL;
  if (!to) return Promise.resolve({ skipped: true });

  const lines = (context || []).filter(([, v]) => v)
    .map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(String(v))}`).join('<br>');

  return send(env, {
    to,
    replyTo: email || undefined,
    subject: `Support: ${subject}`,
    html: layout(env, {
      heading: subject,
      body: `<p style="margin:0 0 12px;"><strong>${escapeHtml(name || email || 'Somebody')}</strong>
             wrote in.</p>
             <div style="margin:0 0 16px;padding:12px 14px;background:#f3f7fb;border-radius:8px;
             white-space:pre-wrap;">${escapeHtml(message)}</div>
             ${lines ? `<p style="margin:0 0 12px;color:#5c7286;font-size:14px;">${lines}</p>` : ''}
             <p style="margin:0;">Reply to this to answer them directly.</p>`,
    }),
  });
}

export function sendDemoStartedEmail(env, { name, email, agencyName, trialDays, phone }) {
  const to = env.NOTIFY_EMAIL;
  if (!to) return Promise.resolve({ skipped: true });
  const rows = [
    ['Email', email],
    ['Phone', phone],
    ['Agency', agencyName],
  ].filter(([, v]) => v);

  return send(env, {
    to,
    replyTo: email || undefined,
    subject: `Demo started: ${agencyName}`,
    html: layout(env, {
      heading: 'Somebody started a demo',
      body: `<p style="margin:0 0 12px;"><strong>${escapeHtml(name || email)}</strong>
             started a ${trialDays} day demo as
             <strong>${escapeHtml(agencyName)}</strong>.</p>
             <p style="margin:0 0 12px;">${rows.map(([k, v]) =>
    `${escapeHtml(k)}: ${escapeHtml(v)}`).join('<br>')}</p>
             <p style="margin:0;">Reply to this to answer them directly. They are not told
             you were sent anything.</p>`,
      cta: { label: 'See the agencies', href: `${appUrl(env)}/admin/agencies` },
    }),
  });
}

export function sendAdminNewSignupEmail(env, user) {
  const to = env.NOTIFY_EMAIL;
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    subject: `Portal access request: ${fullName(user)}`,
    html: layout(env, {
      heading: 'An advisor is waiting for approval',
      body: `<p style="margin:0 0 12px;"><strong>${escapeHtml(fullName(user))}</strong>
             (${escapeHtml(user.email)}) requested access to the advisor portal.</p>
             <p style="margin:0;">Agency: ${escapeHtml(user.agency_name || 'not given')}<br>
             Phone: ${escapeHtml(user.phone || 'not given')}</p>`,
      cta: { label: 'Review in admin', href: `${appUrl(env)}/admin/` },
    }),
  });
}

/**
 * Somebody put their name down on a public page.
 *
 * A sign-up that only exists on a screen nobody has open is a lead that goes
 * cold, and the whole reason for the page is that the advisor stops finding
 * out by accident. Sent to whoever owns the thing that was signed up on, with
 * reply-to set to the person, so answering is one keystroke rather than a
 * trip through the portal to copy an address.
 */
export function sendSignupNoticeEmail(env, { to, advisorFirstName, what, href,
                                             name, email, phone, partySize, notes }) {
  if (!to) return Promise.resolve({ skipped: true });
  const rows = [
    ['Email', email],
    ['Mobile', phone],
    ['How many', partySize ? String(partySize) : ''],
  ].filter(([, v]) => v);

  return send(env, {
    to,
    replyTo: email || undefined,
    subject: `${name} put their name down: ${what}`,
    html: layout(env, {
      heading: `${escapeHtml(name)} is interested`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(advisorFirstName || 'there')},</p>
             <p style="margin:0 0 12px;"><strong>${escapeHtml(name)}</strong> signed up on
             <strong>${escapeHtml(what)}</strong>.</p>
             ${rows.length ? `<p style="margin:0 0 12px;">${rows
               .map(([k, v]) => `${escapeHtml(k)}: ${escapeHtml(v)}`).join('<br>')}</p>` : ''}
             ${notes ? `<p style="margin:0 0 12px;padding:12px 14px;background:#f6f9fc;
               border-radius:8px;">${escapeHtml(notes)}</p>` : ''}
             <p style="margin:0;">Reply to this email to answer them directly.</p>`,
      cta: href ? { label: 'Open it in the portal', href } : undefined,
    }),
  });
}

/**
 * What is due today, and what is already late.
 *
 * One message a day rather than one per task. Late work leads, because it is
 * the part that has gone wrong, and each line says what the task is about:
 * "Ring about the deposit" on its own is not enough to act on from a phone.
 */
export function sendTaskDigestEmail(env, { to, firstName, due = [], late = [], chat = [], groups = [], calls = [] }) {
  const line = (t) => {
    const about = [t.client_name, t.booking_client, t.group_name].filter(Boolean)[0];
    const when = t.due_time ? ` at ${sayClocks(t.due_time)}` : '';
    return `<li style="margin:0 0 6px;">${escapeHtml(t.title)}${escapeHtml(when)}`
      + `${about ? ` <span style="color:#5c7286;">&middot; ${escapeHtml(about)}</span>` : ''}`
      + `${t.priority === 'high' ? ' <strong style="color:#c2410c;">high</strong>' : ''}</li>`;
  };

  const block = (title, rows, colour) => (rows.length
    ? `<p style="margin:0 0 8px;font-weight:600;color:${colour};">${escapeHtml(title)}</p>
       <ul style="margin:0 0 20px;padding-left:20px;">${rows.map(line).join('')}</ul>`
    : '');

  // The deadlines on groups, one short list per group with a way into it.
  const groupBlock = groups.length
    ? `<p style="margin:0 0 8px;font-weight:600;color:${BRAND_NAVY};">Groups to look at</p>`
      + groups.map(({ group, notices }) => `<p style="margin:0 0 4px;color:#2f4459;"><strong>${
        escapeHtml(group.name)}</strong> &middot; <a href="${escapeHtml(
        `${appUrl(env)}/app/group?id=${encodeURIComponent(group.id)}`)}">open the group</a></p>
        <ul style="margin:0 0 16px;padding-left:20px;">${notices.map((n) =>
    `<li style="margin:0 0 6px;">${escapeHtml(n.text)}</li>`).join('')}</ul>`).join('')
    : '';

  // The Monday call list, when there is one this morning.
  const callTotal = calls.reduce((n, l) => n + l.rows.length, 0);
  const callBlock = calls.length
    ? `<p style="margin:8px 0 10px;font-weight:600;color:${BRAND_NAVY};">Who to call this week
         <span style="font-weight:400;color:#5c7286;">&middot; ${callTotal}</span></p>`
      + callListBlocks(calls)
    : '';

  const counts = [
    late.length ? `${late.length} overdue` : '',
    due.length ? `${due.length} due today` : '',
    groups.length ? `${groups.length} group${groups.length === 1 ? '' : 's'} to look at` : '',
    chat.length ? `${chat.length} asking for you` : '',
    callTotal ? `${callTotal} to call` : '',
  ].filter(Boolean).join(', ');

  return send(env, {
    to,
    subject: `Your morning list: ${counts}`,
    html: layout(env, {
      heading: 'Your morning list',
      body: `<p style="margin:0 0 16px;">Morning ${escapeHtml(firstName || 'there')}. Everything that needs you today, in one place.</p>`
        + block('Overdue', late, '#c2410c')
        + block('Due today', due, BRAND_NAVY)
        + groupBlock
        + block('Asking for you in chat', chat, BRAND_NAVY)
        + callBlock
        + `<p style="margin:0;">Ticking anything off stops it appearing here tomorrow${
          chat.length ? ', and reading a conversation stops that one' : ''}.</p>`,
      footer: settingsFooter(env),
      cta: { label: 'Open your list', href: `${appUrl(env)}/app/tasks` },
    }),
  });
}

/**
 * The owners' morning report: the reservations made yesterday across the agency, with the trip total and commission on
 * each and a total at the foot, and under them any that were cancelled yesterday. A day with neither sends a short note.
 */
export function sendOwnerBookingReportEmail(env, { to, firstName, agencyName, dayIso, rows = [], cancelled = [] }) {
  if (!to) return Promise.resolve({ skipped: true });
  const money = (cents) => `$${((cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (!rows.length && !cancelled.length) {
    return send(env, {
      to,
      subject: `${agencyName ? `${agencyName}: ` : ''}No new reservations yesterday`,
      html: layout(env, {
        heading: 'No new reservations yesterday',
        body: `<p style="margin:0 0 6px;">Morning ${escapeHtml(firstName || 'there')}.</p>
          <p style="margin:0;color:#2f4459;">No new reservations were made${agencyName ? ` at ${escapeHtml(agencyName)}` : ''} on ${escapeHtml(usDate(dayIso))}, and none were cancelled.</p>`,
        footer: settingsFooter(env),
        cta: { label: 'Open the reservations', href: `${appUrl(env)}/app/reservations` },
      }),
    });
  }
  const gross = rows.reduce((n, r) => n + (r.grossCents || 0), 0);
  const commission = rows.reduce((n, r) => n + (r.commissionCents || 0), 0);
  const lostGross = cancelled.reduce((n, r) => n + (r.grossCents || 0), 0);
  const lostCommission = cancelled.reduce((n, r) => n + (r.commissionCents || 0), 0);
  const count = rows.length ? `${rows.length} new reservation${rows.length === 1 ? '' : 's'}` : 'No new reservations';
  const lostCount = `${cancelled.length} cancellation${cancelled.length === 1 ? '' : 's'}`;
  const cell = 'padding:8px 6px;border-bottom:1px solid #e2ebf4;vertical-align:top;';
  const rowsHtml = (list) => list.map((r) => `<tr>
      <td style="${cell}"><a href="${escapeHtml(`${appUrl(env)}/app/reservation?id=${encodeURIComponent(r.id)}`)}"
        style="color:${BRAND_NAVY};font-weight:600;text-decoration:none;">${escapeHtml(r.client || 'No name')}</a>${
  r.personal ? ' <span style="color:#5c7286;">(personal)</span>' : ''}<br>
        <span style="color:#5c7286;font-size:13px;">${escapeHtml(r.trip)}${r.departs ? `, ${escapeHtml(usDate(r.departs))}` : ''}</span>${
  r.did ? `<br><span style="color:#2f4459;font-size:13px;">${escapeHtml(r.did)}</span>` : ''}${
  r.reason ? `<br><span style="color:#9a3412;font-size:13px;">Reason: ${escapeHtml(r.reason)}</span>` : ''}</td>
      <td style="${cell}color:#2f4459;">${escapeHtml(r.advisor)}</td>
      <td style="${cell}text-align:right;white-space:nowrap;">${money(r.grossCents)}</td>
      <td style="${cell}text-align:right;white-space:nowrap;">${r.commissionCents ? money(r.commissionCents) : '-'}</td>
    </tr>`).join('');
  const head = 'padding:6px;border-bottom:2px solid #12315e;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#5c7286;text-align:';
  const table = (list, totalGross, totalCommission) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:14px;">
          <tr><th style="${head}left;">Client and trip</th><th style="${head}left;">Advisor</th>
            <th style="${head}right;">Trip total</th><th style="${head}right;">Commission</th></tr>
          ${rowsHtml(list)}
          <tr><td style="padding:10px 6px;font-weight:600;" colspan="2">Total</td>
            <td style="padding:10px 6px;text-align:right;font-weight:600;white-space:nowrap;">${money(totalGross)}</td>
            <td style="padding:10px 6px;text-align:right;font-weight:600;white-space:nowrap;">${money(totalCommission)}</td></tr>
        </table>`;
  const newBlock = rows.length
    ? `<p style="margin:0 0 16px;color:#2f4459;">${escapeHtml(count)}${agencyName ? ` at ${escapeHtml(agencyName)}` : ''} on
          ${escapeHtml(usDate(dayIso))}: <strong>${money(gross)}</strong> in trip total and
          <strong>${money(commission)}</strong> in commission.</p>${table(rows, gross, commission)}`
    : `<p style="margin:0 0 16px;color:#2f4459;">No new reservations were made${agencyName ? ` at ${escapeHtml(agencyName)}` : ''} on ${escapeHtml(usDate(dayIso))}.</p>`;
  const lostBlock = cancelled.length
    ? `<p style="margin:${rows.length ? '28px' : '0'} 0 6px;font-weight:600;color:#c2410c;">Cancelled yesterday
          <span style="font-weight:400;color:#5c7286;">&middot; ${escapeHtml(lostCount)}</span></p>
        <p style="margin:0 0 16px;color:#2f4459;"><strong>${money(lostGross)}</strong> in trip total and
          <strong>${money(lostCommission)}</strong> in commission came off.</p>${table(cancelled, lostGross, lostCommission)}`
    : '';
  const headline = rows.length ? `${count} yesterday, ${money(gross)}` : `${count} yesterday`;
  return send(env, {
    to,
    subject: `${agencyName ? `${agencyName}: ` : ''}${headline}${cancelled.length ? `, ${lostCount}` : ''}`,
    html: layout(env, {
      heading: rows.length ? 'Yesterday\'s new reservations' : 'Yesterday\'s reservations',
      body: `<p style="margin:0 0 6px;">Morning ${escapeHtml(firstName || 'there')}.</p>${newBlock}${lostBlock}`,
      footer: settingsFooter(env),
      cta: { label: 'Open the reservations', href: `${appUrl(env)}/app/reservations` },
    }),
  });
}

/** The call list as email blocks: five short lists, each with its own reason to ring. */
function callListBlocks(lists) {
  // Grouped, because these run to five figures and $12480.00 is a number you
  // have to count the digits of.
  const money = (cents) => `$${((cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // What each row says after the name. Same five reasons the page gives, in
  // one line each.
  const detail = (key, r) => {
    if (key === 'quiet') {
      const months = Math.round(Math.abs(r.days) / 30.44);
      return `quiet ${months >= 24 ? `${Math.floor(months / 12)} years` : `${months} months`}`
        + `, ${money(r.lifetimeCents)} with you`;
    }
    if (key === 'lapsing') {
      return `${money(r.amountCents)} ${r.kind || 'credit'}`
        + `${r.vendor ? ` with ${r.vendor}` : ''}, ${r.days} days left`;
    }
    if (key === 'home') {
      const back = Math.abs(r.days);
      return back === 0 ? 'home today' : `home ${back} days ago`;
    }
    if (r.days === 0) return 'today';
    if (r.days === 1) return 'tomorrow';
    return `in ${r.days} days`;
  };

  const block = (l) => {
    const more = l.rows.length - l.shown.length;
    return `<p style="margin:0 0 6px;font-weight:600;color:${BRAND_NAVY};">
        ${escapeHtml(l.label)}
        <span style="font-weight:400;color:#5c7286;">&middot; ${l.rows.length}${
      l.truncated ? '+' : ''}</span></p>
      <ul style="margin:0 0 18px;padding-left:20px;">${l.shown.map((r) => `
        <li style="margin:0 0 5px;">${escapeHtml(r.name)}
          <span style="color:#5c7286;">&middot; ${escapeHtml(detail(l.key, r))}</span></li>`).join('')}
        ${more > 0 ? `<li style="margin:0 0 5px;color:#5c7286;">and ${more} more</li>` : ''}
      </ul>`;
  };
  return lists.map(block).join('');
}

/**
 * A proposal's link, sent by an advisor to somebody they are putting a trip in front of.
 *
 * One person, one message, answering to the advisor: the link is the point and the words are the advisor's
 * own. Nothing here is a quote, and it says nothing about price.
 */
export function sendQuickProposalEmail(env, { to, replyTo, firstName, advisorName, title, message, url, brand }) {
  const paras = String(message || '').trim().split(/\n{2,}/).filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return send(env, {
    to,
    replyTo,
    subject: `${advisorName} sent you a proposal: ${title}`,
    html: layout(env, {
      brand,
      heading: title,
      body: `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName || 'there')},</p>`
        + (paras || `<p style="margin:0 0 14px;">${escapeHtml(advisorName)} has put this together for you.</p>`)
        + '<p style="margin:0 0 18px;">Open it on any phone or computer. Reply to this email with any questions.</p>',
      cta: { label: 'Open your proposal', href: url },
    }),
  });
}

/**
 * A client answered a proposal: yes, no, a question, or a request for changes.
 *
 * To the advisor, at once, because the useful moment to answer is while they are still looking at it.
 */
export function sendProposalResponseEmail(env, { to, firstName, who, title, kind, body, href }) {
  if (!to) return Promise.resolve({ skipped: true });
  const WORDS = {
    accept: { subject: `${who} said yes to ${title}`, heading: `${who} has said yes`, line: 'They have accepted the proposal for' },
    decline: { subject: `${who} said no to ${title}`, heading: `${who} has said no`, line: 'They have said it is not for them:' },
    question: { subject: `${who} has a question about ${title}`, heading: `${who} has a question`, line: 'They have asked a question about' },
    changes: { subject: `${who} wants changes to ${title}`, heading: `${who} wants changes`, line: 'They would like changes to' },
  };
  const w = WORDS[kind] || WORDS.question;
  return send(env, {
    to,
    subject: w.subject,
    html: layout(env, {
      heading: escapeHtml(w.heading),
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">${escapeHtml(w.line)} <strong>${escapeHtml(title)}</strong>.</p>
             ${body ? `<p style="margin:0 0 12px;padding:12px 14px;background:#f7fafb;border-left:3px solid #c7d9e9;">${escapeHtml(body).replace(/\n/g, '<br>')}</p>`
    : '<p style="margin:0 0 12px;color:#5c7286;">They did not add a note.</p>'}
             <p style="margin:0 0 16px;">${kind === 'accept'
    ? 'Nothing is booked and nothing is paid. Open the quote to make it a reservation when you are ready.'
    : 'Open the quote to read the whole conversation, change it and send it again.'}</p>`,
      cta: { label: 'Open the quote', href },
    }),
  });
}

/** The travel insurance waiver, sent to the client to sign. */
export function sendWaiverEmail(env, { to, replyTo, firstName, advisorName, tripName, url, brand, agencyId, agencyName }) {
  return send(env, {
    to,
    replyTo,
    unsubscribe: { agencyId, agencyName },
    subject: `One last step for ${tripName}`,
    html: layout(env, {
      brand,
      heading: 'Travel insurance',
      body: `<p style="margin:0 0 14px;">Hi ${escapeHtml(firstName || 'there')},</p>
        <p style="margin:0 0 14px;">Before ${escapeHtml(tripName)}, there is one short form to complete: whether you would
        like travel protection for the trip. If you would rather not have it, the form takes a minute and asks for your
        name and email.</p>
        <p style="margin:0 0 18px;">If you would like a quote for insurance instead, just reply to this email.
        ${escapeHtml(advisorName)}</p>`,
      cta: { label: 'Open the form', href: url },
    }),
  });
}

/** Told to the advisor the moment a client signs. */
export function sendWaiverSignedEmail(env, { to, firstName, clientName, signerName, tripName, href }) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    subject: `${clientName} signed the travel insurance waiver`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} declined travel insurance`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
        <p style="margin:0 0 12px;">${escapeHtml(signerName)} signed the waiver for <strong>${escapeHtml(tripName)}</strong>.
        The reservation now shows insurance as declined, and the signed copy is on the reservation.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/** Told to the advisor the moment a client asks for a travel insurance quote. */
export function sendInsuranceQuoteRequestEmail(env, { to, firstName, clientName, tripName, who, email, phone, note, href }) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    replyTo: email || undefined,
    subject: `${clientName} wants a travel insurance quote`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} wants an insurance quote`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
        <p style="margin:0 0 12px;">${escapeHtml(who)} asked for a travel insurance quote for <strong>${escapeHtml(tripName)}</strong>.</p>
        <p style="margin:0 0 12px;">Reach them at ${escapeHtml(email)}${phone ? ` or ${escapeHtml(phone)}` : ''}.</p>
        ${note ? `<p style="margin:0 0 12px;">They wrote: ${escapeHtml(note)}</p>` : ''}
        <p style="margin:0 0 12px;">The reservation now shows insurance as quote requested.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/** The client's own copy of what they signed, with the link to print it. */
export function sendWaiverCopyEmail(env, { to, replyTo, name, advisorName, tripName, signedOn, url, brand, agencyId, agencyName }) {
  return send(env, {
    to,
    replyTo,
    unsubscribe: { agencyId, agencyName },
    subject: `Your travel insurance waiver for ${tripName}`,
    html: layout(env, {
      brand,
      heading: 'Your copy',
      body: `<p style="margin:0 0 14px;">Hi ${escapeHtml(name)},</p>
        <p style="margin:0 0 14px;">Thank you. On ${escapeHtml(signedOn)} you declined travel protection for
        ${escapeHtml(tripName)}. The page below is your copy, and you can print or save it from there.</p>
        <p style="margin:0 0 18px;">If you change your mind, tell ${escapeHtml(advisorName)} and they will send you a
        quote.</p>`,
      cta: { label: 'Open your copy', href: url },
    }),
  });
}

/**
 * The Monday call list.
 *
 * Written as five short lists rather than one long one, because the reason to
 * ring is the useful part and it is different in each: a client who has gone
 * quiet wants asking about next year, a credit about to lapse wants using, and
 * somebody with a birthday on Thursday wants nothing except to be remembered.
 * Rolled into one list they all read as "call these people", which is the
 * version nobody acts on.
 *
 * Names only, no phone numbers. The page has those, and putting a client list
 * into an inbox that may be read on a train is a leak looking for a reason.
 */
export function sendCallListEmail(env, { to, firstName, lists = [] }) {
  const total = lists.reduce((n, l) => n + l.rows.length, 0);
  const headline = lists[0];

  return send(env, {
    to,
    subject: `${total} to call this week, starting with ${headline.rows.length} ${
      headline.label.toLowerCase()}`,
    html: layout(env, {
      heading: 'Who to call this week',
      body: `<p style="margin:0 0 16px;">Morning ${escapeHtml(firstName || 'there')}.`
        + ` Nobody is chasing you for any of these, which is the only reason they need saying.</p>`
        + callListBlocks(lists)
        + `<p style="margin:0;">Ticking a name off on the page keeps it out of next Monday's.</p>`,
      footer: settingsFooter(env),
      cta: { label: 'Open the list', href: `${appUrl(env)}/app/hotlists` },
    }),
  });
}

/**
 * A client has said something on their trip page.
 *
 * The page is read only on purpose, so this is the whole return path: if the
 * note lands in a table nobody opens, "tell me and I will sort it" is a
 * promise the system quietly breaks.
 */
/**
 * The advisor answering, to the client.
 *
 * The other direction of sendTripMessageEmail below. Reply-to is the advisor's
 * own address, so a client who hits reply reaches a person rather than a
 * noreply box, which is the whole reason they wrote in the first place.
 *
 * The link goes to their trip page, where the conversation is, rather than
 * repeating the whole exchange in an inbox.
 */
export function sendTripReplyEmail(env, {
  to, replyTo, clientName, advisorName, tripName, body, href, agencyId, agencyName,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    replyTo,
    unsubscribe: { agencyId, agencyName },
    subject: `${advisorName} replied about ${tripName}`,
    html: layout(env, {
      heading: `A reply about ${escapeHtml(tripName)}`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml((clientName || '').split(' ')[0] || 'there')},</p>
             <p style="margin:0 0 12px;"><strong>${escapeHtml(advisorName)}</strong> wrote:</p>
             <p style="margin:0 0 16px;padding:14px 16px;background:#f6f9fc;border-radius:8px;
               white-space:pre-wrap;">${escapeHtml(body)}</p>
             <p style="margin:0;">You can answer on your trip page, or just reply to this email.</p>`,
      cta: { label: 'Open your trip page', href },
    }),
  });
}

export function sendTripMessageEmail(env, { to, firstName, clientName, tripName, body, href }) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    subject: `${clientName} left a note about ${tripName}`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} has a question`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">They left this on their trip page for
             <strong>${escapeHtml(tripName)}</strong>:</p>
             <p style="margin:0 0 16px;padding:14px 16px;background:#f6f9fc;border-radius:8px;
               white-space:pre-wrap;">${escapeHtml(body)}</p>
             <p style="margin:0;">The page cannot change anything, so nothing has happened to the reservation.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/**
 * Asking a client how it was, and who else would love it.
 *
 * Sent to the client, over the advisor's name, with a reply-to that reaches a
 * person. It goes to the trip page they already have rather than to a form
 * nobody has seen before: the link in their inbox from three months ago and
 * this one are the same address, which is the whole reason that page exists.
 *
 * One ask. The second and third time a portal asks somebody for a review is
 * how an advisor's name ends up in a spam folder, so the count is kept on the
 * row and the screen shows it rather than a cron deciding on its own.
 */
export function sendReviewRequest(env, {
  to, replyTo, clientName, advisorName, agencyName, advisorPhone, tripName, href, agencyId,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  const trip = tripName || 'your trip';
  return send(env, {
    to,
    replyTo,
    unsubscribe: { agencyId, agencyName },
    subject: `How was ${trip}?`,
    html: layout(env, {
      heading: 'Welcome home',
      body: `<p style="margin:0 0 12px;">Hello ${escapeHtml(clientName || 'there')},</p>
             <p style="margin:0 0 12px;">I hope ${escapeHtml(trip)} was everything you
             wanted. If you have a minute, your trip page has a box at the bottom now:
             tell me how it went, and say whether I may quote you.</p>
             <p style="margin:0 0 12px;">There is a second box under it, and it is the one
             that matters most to me. If somebody came to mind while you were away who
             would love this, leave me their name. That is how most of my work arrives.</p>
             <p style="margin:0;">Either way, thank you for travelling with me.</p>`,
      cta: { label: 'Open your trip page', href },
      footer: [
        escapeHtml(advisorName || ''),
        agencyName ? escapeHtml(agencyName) : '',
        replyTo ? `<a href="mailto:${escapeHtml(replyTo)}" style="color:#6b7a8c;">${
          escapeHtml(replyTo)}</a>` : '',
        advisorPhone ? `<a href="tel:${escapeHtml(advisorPhone)}" style="color:#6b7a8c;">${
          escapeHtml(advisorPhone)}</a>` : '',
      ].filter(Boolean).join(' &middot; '),
    }),
  });
}

/**
 * A form, sent to one person rather than posted at the world.
 *
 * Over the advisor's name and reply-to, because the reply is the point: half
 * the people who get this will answer the email instead of the form, and that
 * is a perfectly good outcome that has to land somewhere useful.
 *
 * No mention of how many questions there are. The form says, at the top, how
 * few of them are required; saying it twice reads as an apology for the thing
 * being sent.
 */
export function sendFormInviteEmail(env, {
  to, replyTo, clientName, advisorName, agencyName, advisorPhone, formName, note, href, agencyId,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  const who = clientName ? escapeHtml(clientName.split(' ')[0]) : 'there';
  return send(env, {
    to,
    replyTo,
    unsubscribe: { agencyId, agencyName },
    subject: `${formName}${advisorName ? ` from ${advisorName}` : ''}`,
    html: layout(env, {
      heading: escapeHtml(formName),
      body: `<p style="margin:0 0 12px;">Hello ${who},</p>
             ${note ? `<p style="margin:0 0 12px;">${escapeHtml(note)}</p>` : ''}
             <p style="margin:0 0 12px;">Here are the questions I mentioned. Answer what you
             like and skip the rest, and we can go through the others when we speak.</p>
             <p style="margin:0;">It saves us both a lot of back and forth, and it is what
             makes the difference between something off a brochure and something built
             round you.</p>`,
      cta: { label: 'Open the questions', href },
      footer: [
        escapeHtml(advisorName || ''),
        agencyName ? escapeHtml(agencyName) : '',
        replyTo ? `<a href="mailto:${escapeHtml(replyTo)}" style="color:#6b7a8c;">${
          escapeHtml(replyTo)}</a>` : '',
        advisorPhone ? `<a href="tel:${escapeHtml(advisorPhone)}" style="color:#6b7a8c;">${
          escapeHtml(advisorPhone)}</a>` : '',
      ].filter(Boolean).join(' &middot; '),
    }),
  });
}

/**
 * A client has picked one of the options.
 *
 * The one message in this file that is genuinely good news, and it is time
 * sensitive: somebody has just decided, and the gap between deciding and being
 * confirmed is where people go cold.
 */
export function sendOptionChosenEmail(env, {
  to, firstName, clientName, tripName, optionLabel, amountCents, href,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  const price = amountCents
    ? ` at ${'$'}${((amountCents || 0) / 100).toFixed(2)}`
    : '';
  return send(env, {
    to,
    subject: `${clientName} chose ${optionLabel}`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} has chosen`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">They picked
             <strong>${escapeHtml(optionLabel)}</strong>${escapeHtml(price)} for
             <strong>${escapeHtml(tripName)}</strong>.</p>
             <p style="margin:0 0 16px;">Nothing has been booked and nothing has been paid.
             The reservation still shows whatever price you last put on it, so confirm the
             option on the record when you are ready.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/**
 * The client said no.
 *
 * Sent because the alternative is finding out by looking, and nobody looks at
 * a quote they are waiting on. It carries the reason if they left one, in
 * their words and not summarised, because the whole value of this message is
 * the difference between "too much" and "the dates moved": one of those is a
 * lost client and the other is a re-quote.
 *
 * No call to arms and no advice. An advisor reading this knows what to do
 * about their own client better than a portal does.
 */
export function sendQuoteDeclinedEmail(env, {
  to, firstName, clientName, tripName, reason, href,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    subject: `${clientName} said no to ${tripName}`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} has said no`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">They have said none of the options work for
             <strong>${escapeHtml(tripName)}</strong>.</p>
             ${reason ? `<p style="margin:0 0 12px;padding:12px 14px;background:#f7fafb;
               border-left:3px solid #c7d9e9;">${escapeHtml(reason)}</p>`
    : '<p style="margin:0 0 12px;color:#5c7286;">They did not say why.</p>'}
             <p style="margin:0 0 16px;">Nothing has changed on the reservation except that
             it is no longer waiting on them. Any option they had picked has been cleared.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/**
 * A demo is running out, or has.
 *
 * The one thing it has to say, in every version, is that their work is safe.
 * Somebody who has spent a fortnight putting real clients in wants to know
 * that before they want to know anything about pricing.
 */
/**
 * Telling somebody their demo is running out.
 *
 * replyTo matters more here than anywhere else in this file. The ended version
 * says "Reply to this and we will switch it back on", and the portal sends as
 * noreply@, so without it the one sentence asking a warm prospect to get in
 * touch pointed them at an address nobody reads. It goes to NOTIFY_EMAIL,
 * which is whoever runs the portal rather than any agency.
 */
export function sendTrialNoticeEmail(env, { to, copyTo, agencyName, days, appUrl }) {
  if (!to) return Promise.resolve({ skipped: true });

  const ended = days === 0;
  const when = ended ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;

  const subject = ended
    ? `Your ${agencyName} demo has ended`
    : `Your ${agencyName} demo ends ${when}`;

  const body = ended
    // No number here either, for the reason in trialOver: whoever is reading
    // it signed up under whatever the trial length was that day.
    ? `<p style="margin:0 0 12px;">Your demo has ended, so the portal is closed for now.</p>
       <p style="margin:0 0 12px;"><strong>Everything you put in is still there.</strong> Every
       client, every reservation, every payment. Nothing has been deleted and nothing will be
       while we are talking.</p>
       <p style="margin:0 0 16px;">Reply to this and we will switch it back on. Carrying on
       keeps all of it exactly where it is: there is nothing to move or import.</p>`
    : `<p style="margin:0 0 12px;">Your demo of Trip Vara ends <strong>${escapeHtml(when)}</strong>.</p>
       <p style="margin:0 0 12px;">If you carry on, everything you have entered stays exactly
       where it is. There is no export, no import, and nothing to set up again: the same
       account keeps working.</p>
       <p style="margin:0 0 16px;">If you would rather not, you need do nothing at all.</p>`;

  return send(env, {
    to: copyTo ? [to, copyTo] : to,
    replyTo: env.NOTIFY_EMAIL || undefined,
    subject,
    html: layout(env, {
      heading: ended ? 'Your demo has ended' : `Your demo ends ${when}`,
      body,
      cta: ended ? undefined : { label: 'Open the portal', href: `${appUrl}/app/` },
    }),
  });
}

/**
 * The client said yes.
 *
 * The one message in this file that is unambiguously good news and the most
 * time sensitive thing the portal sends. Somebody has just decided, the space
 * is not held, and the gap between deciding and being confirmed is where
 * people go cold and where a price moves.
 */
export function sendQuoteAcceptedEmail(env, {
  to, firstName, clientName, tripName, amountCents, note, href,
}) {
  if (!to) return Promise.resolve({ skipped: true });
  const money = (cents) => `$${((cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
  return send(env, {
    to,
    subject: `${clientName} said yes to ${tripName}`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} has said yes`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">They have accepted the quote for
             <strong>${escapeHtml(tripName)}</strong>${amountCents
    ? ` at ${escapeHtml(money(amountCents))}` : ''}.</p>
             ${note ? `<p style="margin:0 0 12px;padding:12px 14px;background:#f7fafb;
               border-left:3px solid #c7d9e9;">${escapeHtml(note)}</p>` : ''}
             <p style="margin:0 0 16px;">Nothing is booked and nothing is paid. The space and
             the price are held by the vendor or they are not, and that is the part only you
             can find out.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}

/** The six digit code for somebody signing in without their phone. */
export function sendMfaCodeEmail(env, user, code) {
  return send(env, {
    to: user.email,
    subject: `Your Trip Vara sign-in code is ${code}`,
    html: layout(env, {
      heading: 'Your sign-in code',
      body: `<p style="margin:0 0 12px;">Enter this code to finish signing in. It is good for 10 minutes and works once.</p>
             <p style="margin:0 0 12px;font-size:28px;font-weight:700;letter-spacing:.2em;">${escapeHtml(code)}</p>
             <p style="margin:0;">If this was not you, somebody has your password. Change it as soon as you can.</p>`,
    }),
  });
}

export function sendPasswordResetEmail(env, user, token) {
  const minutes = Number(env.RESET_TTL_MINUTES || 60);
  return send(env, {
    to: user.email,
    subject: 'Reset your Trip Vara portal password',
    html: layout(env, {
      heading: 'Reset your password',
      body: `<p style="margin:0 0 12px;">Use the button below to set a new password. The link is good for
             ${minutes} minutes and can only be used once.</p>
             <p style="margin:0;">If you did not ask for this, you can ignore this email. Nothing changes
             until the link is used.</p>`,
      cta: { label: 'Set a new password', href: `${appUrl(env)}/reset-password?token=${encodeURIComponent(token)}` },
    }),
  });
}

/**
 * Ask Resend about the account behind RESEND_API_KEY.
 *
 * The send path is deliberately best effort and the password-reset endpoint
 * always answers the same way so it cannot be used to enumerate addresses.
 * That means neither can tell you whether mail actually goes out. This does:
 * it reports whether the key is accepted and whether the domain in MAIL_FROM
 * is verified, which is the usual reason a send silently fails.
 */
export async function checkResend(env) {
  if (!env.RESEND_API_KEY) return { configured: false };

  let res;
  try {
    res = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` },
    });
  } catch (e) {
    return { configured: true, reachable: false, error: String(e) };
  }

  if (res.status === 401 || res.status === 403) {
    return { configured: true, keyValid: false, error: 'Resend rejected the API key.' };
  }
  if (!res.ok) {
    return { configured: true, keyValid: true, error: `Resend returned ${res.status}.` };
  }

  const body = await res.json().catch(() => ({}));
  const domains = (body.data || []).map((d) => ({
    name: d.name,
    status: d.status,
    region: d.region,
  }));

  // The domain we actually send from, pulled out of MAIL_FROM.
  const from = String(env.MAIL_FROM || '');
  const match = from.match(/@([^>\s]+)/);
  const sendDomain = match ? match[1].toLowerCase() : null;
  const entry = domains.find((d) => (d.name || '').toLowerCase() === sendDomain) || null;

  return {
    configured: true,
    keyValid: true,
    sendDomain,
    sendDomainStatus: entry ? entry.status : 'not added to Resend',
    canSend: Boolean(entry && entry.status === 'verified'),
    domains,
  };
}

/**
 * Send a real email and return what Resend actually said.
 *
 * Every other send here is best effort and swallows failures, which is right
 * for request paths but means a broken setup is invisible. This one surfaces
 * the status and body so an admin can see the real reason a message did not
 * arrive. Admin only, and it sends for real.
 */
export async function sendTestEmail(env, to) {
  if (!env.RESEND_API_KEY) return { ok: false, reason: 'RESEND_API_KEY is not set.' };

  const payload = {
    from: env.MAIL_FROM || 'Trip Vara <noreply@tripvaratravel.com>',
    to: [to],
    subject: 'Trip Vara portal test email',
    html: layout(env, {
      heading: 'Email is working',
      body: '<p style="margin:0;">If you are reading this, the portal can send mail. Nothing else to do.</p>',
      cta: { label: 'Open the portal', href: `${appUrl(env)}/login` },
    }),
  };
  payload.text = plainText(payload.html);

  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return { ok: false, reason: 'Could not reach Resend.', detail: String(e) };
  }

  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text }; }

  return {
    ok: res.ok,
    status: res.status,
    from: payload.from,
    to,
    // Resend puts the reason for a rejection in the body, and it is the only
    // place the real cause ever appears.
    response: body,
  };
}

/**
 * An email sent by an automation step.
 *
 * Unlike the transactional templates above, the body is written by an advisor
 * in the automation builder, so it is escaped and line breaks are converted
 * rather than trusted as HTML. Someone pasting an angle bracket into a
 * follow-up should not be able to break the message or inject markup.
 *
 * This one throws on failure, deliberately. The automation engine needs to
 * know a send failed so it can retry, where a signup email failing must never
 * break the signup.
 */
/**
 * Turn a web address somebody typed into one they can click.
 *
 * The body of these is plain text, escaped, with newlines turned into breaks.
 * A link pasted into it therefore arrived as grey text. Some mail clients
 * quietly linkify a bare URL in an HTML part and some do not, and the one that
 * does not is always the one the client you most wanted to reach is using.
 *
 * Runs on the already-escaped string, so the URL it matches cannot contain a
 * bracket or a quote and cannot close the attribute it is going into. Trailing
 * punctuation is left outside the link, because "see example.com/deal." should
 * not send anybody to a path with a full stop on the end.
 */
export function linkify(escaped) {
  return String(escaped).replace(
    /\bhttps?:\/\/[^\s<>"']+/g,
    (url) => {
      const trimmed = url.replace(/[.,;:!?)\]]+$/, '');
      const tail = url.slice(trimmed.length);
      return `<a href="${trimmed}" style="color:#12315e;">${trimmed}</a>${tail}`;
    },
  );
}

/**
 * The message an automation sends, before its way out is added. One function for the send and for the preview an owner reads
 * while writing it, so what they see is built by the same code as what goes out.
 */
export function automationEmailHtml(env, subject, body) {
  return layout(env, {
    heading: subject,
    body: `<p style="margin:0;">${linkify(escapeHtml(body)).replace(/\n/g, '<br>')}</p>`,
  });
}

export async function sendAutomationEmail(env, to, subject, body, { unsubscribe, replyTo, internal = false } = {}) {
  // Neither of these improves by waiting five minutes and asking again.
  if (!env.RESEND_API_KEY) {
    throw new PermanentError('Email is not configured: the RESEND_API_KEY secret is not set on the Worker.');
  }
  if (!to) throw new PermanentError('No recipient address.');
  // A message to a client carries its way out, and this is where that is made certain
  // rather than left to each caller to remember. Only a note to the team's own address,
  // which says so with internal, may go without one.
  if (!internal && !unsubscribe) {
    throw new PermanentError('An email to a client has to carry its way out. Pass the unsubscribe details, or mark it internal.');
  }

  const baseHtml = automationEmailHtml(env, subject, body);
  // Every message to a client carries its way out. See unsubscribeParts.
  const parts = unsubscribe ? await unsubscribeParts(env, { to, ...unsubscribe }) : null;
  const html = withUnsubscribe(baseHtml, parts);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM || 'Trip Vara <noreply@tripvaratravel.com>',
      to: [to],
      // So a client who answers writes to a person and not to noreply@.
      ...(replyTo ? { reply_to: [replyTo] } : {}),
      ...(parts ? { headers: parts.headers } : {}),
      subject,
      html,
      text: plainText(html),
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const message = `Resend returned ${res.status}. ${detail.slice(0, 200)}`;
    // 429 is rate limiting and 5xx is Resend having a bad day: both are worth
    // another go. A 401, 403 or 422 is a bad key, an unverified sending
    // domain or an address Resend will not accept, and those stay broken
    // until someone changes something.
    const transient = res.status === 429 || res.status >= 500;
    throw transient ? new Error(message) : new PermanentError(message);
  }
  return { ok: true };
}

/**
 * A payment reminder, sent to the client by their advisor.
 *
 * Written as the advisor rather than as the software: the client has a
 * relationship with a person, and a message that reads like a system
 * notification invites being ignored. The reply-to is the advisor's own
 * address for the same reason.
 *
 * The deadline is stated as a date and as what happens after it, because
 * "balance due 26 September" and "the cruise line will cancel your booking on
 * 26 September" get very different response rates.
 */
/** The links in a message, with the words on them, for somebody checking what it will send people to. */
export function linksIn(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*?href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) && out.length < 20) {
    const href = m[1].replace(/&amp;/g, '&');
    if (!/^(https?:|mailto:|tel:)/i.test(href) || seen.has(href)) continue;
    seen.add(href);
    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim();
    out.push({ text: text || href, href });
  }
  return out;
}

/**
 * A message exactly as it will leave: the footer with its way out, the plain text version, the
 * headers, and what is attached. The preview an advisor reads before pressing send and the send
 * itself both come from here, so what is read is what goes.
 *
 * attachments is a list of { filename, content } with the content base64. Nothing a statement
 * sends carries one today; it is part of the shape so that the day something does, the preview
 * lists it, because both read this.
 */
export async function messageAsSent(env, { to, replyTo, subject, html, unsubscribe, attachments = [] }) {
  // A message to a client carries its way out. See unsubscribeParts.
  const parts = unsubscribe && to ? await unsubscribeParts(env, { to, ...unsubscribe }) : null;
  const finalHtml = withUnsubscribe(html, parts);
  return {
    from: env.MAIL_FROM || 'Trip Vara <noreply@tripvaratravel.com>',
    to: to || null,
    replyTo: replyTo || null,
    subject,
    html: finalHtml,
    text: plainText(finalHtml),
    headers: parts ? parts.headers : null,
    attachments,
    links: linksIn(finalHtml),
  };
}

/**
 * Sends an already-rendered message, and is honest about why it failed.
 *
 * The retry ladder above it treats a thrown Error as worth trying again and a
 * PermanentError as not. A missing API key and a rejected address will fail
 * exactly the same way on the tenth attempt as the first.
 */
export async function sendHtml(env, { to, replyTo, subject, html, unsubscribe, attachments = [], bcc = '' }) {
  if (!env.RESEND_API_KEY) {
    throw new PermanentError('Email is not configured: the RESEND_API_KEY secret is not set on the Worker.');
  }
  if (!to) throw new PermanentError('There is no address to send to.');

  // The message exactly as it leaves, by the same function the preview reads. See messageAsSent.
  const m = await messageAsSent(env, { to, replyTo, subject, html, unsubscribe, attachments });

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: m.from,
      to: [to],
      // A silent copy, for an advisor who wants to see exactly what their client was sent.
      ...(bcc && bcc.toLowerCase() !== String(to).toLowerCase() ? { bcc: [bcc] } : {}),
      ...(replyTo ? { reply_to: [replyTo] } : {}),
      ...(m.headers ? { headers: m.headers } : {}),
      subject,
      html: m.html,
      text: m.text,
      ...(m.attachments.length
        ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: a.content })) } : {}),
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const message = `Resend returned ${res.status}. ${detail.slice(0, 200)}`;
    const transient = res.status === 429 || res.status >= 500;
    throw transient ? new Error(message) : new PermanentError(message);
  }
  return { ok: true, subject };
}

/**
 * What each kind of payment is called when a client is asked for it.
 *
 * The reminder used to be written for a final balance and sent for every kind,
 * so a deposit chase went out with the subject "Final payment is due" and a
 * body calling $1,900 "the balance" of a $9,480 trip. Wrong twice in one
 * sentence, and the reading a client takes from it, that the trip costs $1,900,
 * is the expensive one.
 */
const REMIND_WORD = {
  deposit: { subject: 'Deposit', noun: 'deposit' },
  installment: { subject: 'Payment', noun: 'payment' },
  final: { subject: 'Final payment', noun: 'balance' },
};

export async function sendPaymentReminder(env, {
  to, replyTo, clientName, advisorName, agencyName, advisorPhone,
  amountCents, dueDate, hard, tripName, vendor, confirmation, kind, agencyId,
}) {
  if (!env.RESEND_API_KEY) {
    throw new PermanentError('Email is not configured: the RESEND_API_KEY secret is not set on the Worker.');
  }
  if (!to) throw new PermanentError('That client has no email address on file.');

  const money = (cents) => `$${((cents || 0) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })}`;
  const when = usDate(dueDate);

  const trip = [tripName, vendor].filter(Boolean).join(' with ') || 'your trip';
  const word = REMIND_WORD[kind] || REMIND_WORD.final;
  const subject = hard
    ? `${word.subject} for ${trip} is due ${when}`
    : `A reminder about your ${word.noun} for ${trip}`;

  const lines = [
    `Hello ${clientName || 'there'},`,
    hard
      ? `This is a reminder that the ${word.noun} of ${money(amountCents)} for ${trip} is due on ${when}. `
        + `This date is set by the vendor, and the booking may be cancelled if it passes unpaid.`
      // No date on a soft reminder, on purpose. The date on a soft row is the
      // advisor's own reminder ten days early, not anything the vendor set, and
      // giving a client a deadline nobody agreed to is worse than giving none.
      : `Just a friendly note that the ${word.noun} of ${money(amountCents)} for ${trip} will be due shortly. `
        + `I like to give plenty of notice so nothing is rushed.`,
    confirmation ? `Your confirmation number is ${confirmation}.` : '',
    'If you have already sent this, please ignore this note. Otherwise reply here and I will take care of it.',
    `Thank you,\n${advisorName || 'Your travel advisor'}${agencyName ? `\n${agencyName}` : ''}`,
  ].filter(Boolean);

  // The agency's own form for authorizing a card, with the amount and the date to put in it. Only where
  // the agency has one: this portal takes no card, so the link goes to somewhere that does.
  const formUrl = await paymentFormFor(env, agencyId);
  const cardParagraph = formUrl
    ? `<p style="margin:0 0 14px;">To pay by card, authorize it on the agency's secure form:
        <a href="${escapeHtml(formUrl)}" style="color:#12315e;font-weight:600;">Authorize your payment</a>.
        It asks for the amount, <strong>${money(amountCents)}</strong>${hard
          ? `; the date to charge it on or after, <strong>${escapeHtml(when)}</strong>` : ''}${confirmation
          ? `; and your trip confirmation number, <strong>${escapeHtml(confirmation)}</strong>` : ''}.
        Your card is not charged before that date.</p>` : '';
  const paragraphs = lines.map((p) => `<p style="margin:0 0 14px;">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`);
  // Before the sign off, which is the last line.
  paragraphs.splice(Math.max(paragraphs.length - 1, 0), 0, cardParagraph);

  const html = layout(env, {
    heading: hard ? 'Payment due' : 'A gentle reminder',
    body: paragraphs.join(''),
    // Somewhere to go and look, rather than a number to take on trust. This
    // message quotes one amount and one date out of a schedule the client has
    // never seen in full, and the reply it invites costs the advisor an email
    // to answer. The portal answers it without either of them doing anything.
    //
    // No trip link here on purpose: a reminder is raised against a payment row
    // and several rows on several bookings can fall due the same week, so the
    // page that shows all of them is the honest destination.
    cta: { label: 'See your payment schedule', href: `${appUrl(env)}/portal` },
    // The signature stays the advisor. See the note above layout(): the button
    // is where the software may speak, the foot is where the person does.
    footer: [
      escapeHtml(advisorName || ''),
      agencyName ? escapeHtml(agencyName) : '',
      replyTo ? `<a href="mailto:${escapeHtml(replyTo)}" style="color:#6b7a8c;">${
        escapeHtml(replyTo)}</a>` : '',
      // A number to ring. This message tells a client their booking may be
      // cancelled if a date passes, and the only way back was to reply to an
      // email and wait. The proposal and the invoice both carry the phone;
      // the most urgent thing the portal sends did not.
      advisorPhone ? `<a href="tel:${escapeHtml(advisorPhone)}" style="color:#6b7a8c;">${
        escapeHtml(advisorPhone)}</a>` : '',
    ].filter(Boolean).join(' &middot; '),
  });

  // Every message to a client carries its way out, this one included. What it stops
  // is the automatic reminder: a person who unsubscribes still hears from their
  // advisor, and the advisor can see on the client's record that they asked.
  const parts = await unsubscribeParts(env, { to, agencyId, agencyName });
  const finalHtml = withUnsubscribe(html, parts);

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM || 'Trip Vara <noreply@tripvaratravel.com>',
      to: [to],
      ...(replyTo ? { reply_to: [replyTo] } : {}),
      ...(parts ? { headers: parts.headers } : {}),
      subject,
      html: finalHtml,
      text: plainText(finalHtml),
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const message = `Resend returned ${res.status}. ${detail.slice(0, 200)}`;
    const transient = res.status === 429 || res.status >= 500;
    throw transient ? new Error(message) : new PermanentError(message);
  }
  return { ok: true, subject };
}

/**
 * Telling the advisor a client has looked.
 *
 * The first time only, and only when it was a person: the caller decides that.
 * Goes to the advisor, never the client, and says only what happened. It does
 * not say the client has read or understood anything, because opening a page
 * is not that.
 */
export function sendTripViewedEmail(env, { to, firstName, clientName, tripName, what, href }) {
  if (!to) return Promise.resolve({ skipped: true });
  return send(env, {
    to,
    subject: `${clientName} opened ${what}`,
    html: layout(env, {
      heading: `${escapeHtml(clientName)} opened ${escapeHtml(what)}`,
      body: `<p style="margin:0 0 12px;">Hi ${escapeHtml(firstName || 'there')},</p>
             <p style="margin:0 0 12px;">${escapeHtml(clientName)} has just opened ${escapeHtml(what)}
             for <strong>${escapeHtml(tripName)}</strong>.</p>
             <p style="margin:0;">That is the first time, so this is the only note you will get
             about it. Every visit after is on the reservation.</p>`,
      cta: { label: 'Open the reservation', href },
    }),
  });
}
