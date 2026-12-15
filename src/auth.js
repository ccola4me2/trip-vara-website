// Advisor accounts: signup, sign-in, sessions, password reset, and the
// helpers the router uses to gate pages.
//
// Access model: an advisor signs up, the account lands in 'pending', and an
// admin approves it before it can reach anything under /app. That is the same
// gate the CruiseShoppers advisor side uses.

import {
  json, badRequest, unauthorized, forbidden,
  cookieHeader, clearCookieHeader, parseCookies,
  hashPassword, verifyPassword, randomToken, sha256Hex,
  isValidEmail, normalizeEmail, clean, readJson, now,
} from './util.js';
import { validZone } from './eventzone.js';
import * as db from './db.js';
import { getAgencyBySlug, houseAgency } from './brand.js';
import {
  sendAdvisorPendingEmail, sendAdminNewSignupEmail, sendPasswordResetEmail, sendMfaCodeEmail,
} from './email.js';
import {
  TRUST_COOKIE, trustDays, mfaReady, mfaRequired, mfaOn, createChallenge, getChallenge, dropChallenge,
  failAttempt, newEmailCode, checkEmailCode, checkSecondStep, beginSetup, confirmSetup,
  rememberDevice, deviceTrusted, forgetAllDevices,
} from './mfa.js';

export const SESSION_COOKIE = 'tv_session';

function sessionTtlSeconds(env) {
  const days = Number(env.SESSION_TTL_DAYS || 30);
  return (Number.isFinite(days) && days > 0 ? days : 30) * 86400;
}

function resetTtlSeconds(env) {
  const minutes = Number(env.RESET_TTL_MINUTES || 60);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : 60) * 60;
}

/** Public shape of a user. Never leaks password_hash. */
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    firstName: u.first_name,
    lastName: u.last_name,
    name: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email,
    phone: u.phone,
    agencyName: u.agency_name,
    role: u.role,
    status: u.status,
    // Null, not 100. No agreement recorded is a different fact from an
    // agreement that the advisor keeps everything, and the admin screen has to
    // be able to tell them apart to show a blank field rather than a number
    // nobody typed.
    defaultSplitPct: u.default_split_pct === null || u.default_split_pct === undefined
      ? null : Number(u.default_split_pct),
    agencyAddress: u.agency_address,
    sellerOfTravel: u.seller_of_travel,
    // Where leads are announced, which is not always where they sign in.
    notifyEmail: u.notify_email,
    // The zone their day is in, blank until somebody sets it (the portal's own is used meanwhile).
    timezone: u.timezone || '',
    // Whether the portal chases their clients for payment on their behalf.
    autoRemindClients: Boolean(u.auto_remind_clients),
    // Whether Monday brings them the list of people nothing else is chasing.
    weeklyCallList: u.weekly_call_list === undefined ? true : Boolean(u.weekly_call_list),
    // On unless switched off. The morning email already goes out, so a row
    // written before this existed has to read as on rather than as off.
    taskDigest: u.task_digest === undefined ? true : Boolean(u.task_digest),
    alertsFeed: u.alerts_feed === undefined ? true : Boolean(u.alerts_feed),
    // Off until a browser has been asked. There is nothing to push to before
    // that, so on would be a promise the portal cannot keep.
    pushAlerts: Boolean(u.push_alerts),
    // On unless switched off, like the bell and the digest. A message is
    // somebody waiting, and a row written before this switch existed has to
    // read as on rather than as off.
    chatToasts: u.chat_toasts === undefined ? true : Boolean(u.chat_toasts),
    // Which agency they are in, and whether they run the portal itself.
    agencyId: u.agency_id || null,
    platformOwner: Boolean(u.platform_owner),
    // Written when an admin approves the account and read by nobody until
    // now, which made it a fact the database kept to itself.
    approvedAt: u.approved_at,
    lastLoginAt: u.last_login_at,
  };
}

// ---------------------------------------------------------------------------
// Session lookup
// ---------------------------------------------------------------------------
export async function getCurrentUser(request, env) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (!token) return null;
  return db.getSessionUser(env, await sha256Hex(token));
}

export function isAdmin(user) {
  return Boolean(user && user.role === 'admin' && user.status === 'active');
}

/**
 * Is this session sitting in somebody else's seat?
 *
 * One identity at a time. While acting as somebody the session IS them, and
 * the handful of places that must know the difference ask here rather than
 * reading the column, so a shared module never has to know which portal it is
 * running on.
 */
export function borrowedSeat(user) {
  return Boolean(user && user.acting_as);
}

/**
 * Who actually signed in, whoever the session is currently working as.
 *
 * Used by the two handlers that have to work while acting: stopping, and
 * saying so on the page. Everything else wants the effective user and gets it
 * from requireUser without knowing any of this exists.
 */
export function realUserOf(user) {
  if (!user) return null;
  return {
    id: user.real_user_id,
    email: user.real_email,
    name: `${user.real_first_name || ''} ${user.real_last_name || ''}`.trim(),
    role: user.real_role,
    platformOwner: Boolean(user.real_platform_owner),
    agencyId: user.real_agency_id,
  };
}

export function isActiveAdvisor(user) {
  return Boolean(user && user.status === 'active');
}

/**
 * For API handlers: returns { user } or { response } to return immediately.
 *
 * The trial check lives here rather than on each handler because every handler
 * already comes through this door. A demo that expires has to stop working
 * everywhere at once, and a list of places to remember to check is a list with
 * one missing.
 */
export async function requireUser(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) return { response: unauthorized() };
  if (user.status === 'pending') {
    return { response: forbidden('Your account is awaiting approval.') };
  }
  if (user.status !== 'active') {
    return { response: forbidden('This account is not active.') };
  }
  const over = await trialOver(env, user);
  if (over) return { response: forbidden(over) };
  return { user };
}

/**
 * Whether this user's agency is a demo that has run out.
 *
 * Returns the sentence to show them, or null. Best effort on the read: a
 * database hiccup should not lock a paying agency out of their own portal, and
 * the sweep will catch a genuinely expired demo either way.
 */
export async function trialOver(env, user) {
  if (!user || !user.agency_id) return null;
  // The portal's own operator is never locked out of it.
  if (user.platform_owner) return null;
  let agency;
  try {
    agency = await env.DB.prepare(
      "SELECT plan, trial_ends_at FROM agencies WHERE id = ? AND plan = 'demo'"
    ).bind(user.agency_id).first();
  } catch {
    return null;
  }
  if (!agency || !agency.trial_ends_at) return null;
  if (agency.trial_ends_at > now()) return null;
  // No number in this sentence, deliberately. It is read off TRIAL_DAYS as it
  // is today, and the person reading it signed up under whatever it was then:
  // the length changed from fourteen to seven on 2026-10-21 and an agency
  // mid-trial was told its fourteen days had been seven. Their own end date is
  // on the record and the one they were told about; this message only has to
  // say that it has passed.
  return 'Your demo has ended. Everything you entered is still here. '
    + 'Get in touch and we will switch the account on.';
}

/**
 * Owns an agency. Not the same as running the portal, and the difference
 * started mattering the day demos became self serve.
 *
 * Before that, every role === 'admin' was somebody approved by hand. Now a
 * stranger is one three minutes after filling in a form, so anything that
 * reaches past their own agency needs requirePlatformOwner instead.
 */
export async function requireAdmin(request, env) {
  const { user, response } = await requireUser(request, env);
  if (response) return { response };
  // One identity at a time. While acting as somebody the session IS them, so
  // isAdmin already says no; this says why, and shuts the ambiguous case where
  // a suspension or a plan change gets made by a session that reads as
  // somebody else entirely.
  if (user.acting_as) {
    return { response: forbidden('Stop working as somebody before using the admin screens.') };
  }
  if (!isAdmin(user)) return { response: forbidden('Admin access required.') };
  return { user };
}

/**
 * Runs the portal itself.
 *
 * For everything whose blast radius is wider than one agency: reading the
 * portal's own health, sending mail as it, running a pass over every advisor
 * in it, and driving the shared catalog. An agency owner is not one of these,
 * however much of their own agency they own.
 */
export async function requirePlatformOwner(request, env) {
  const { user, response } = await requireAdmin(request, env);
  if (response) return { response };
  if (!user.platform_owner) {
    return { response: forbidden('That is for whoever runs the portal.') };
  }
  return { user };
}

// ---------------------------------------------------------------------------
// Signup
// ---------------------------------------------------------------------------
export async function handleSignup(request, env) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = String(body.password || '');
  const firstName = clean(body.firstName, 80);
  const lastName = clean(body.lastName, 80);
  const phone = clean(body.phone, 40);
  const agencyName = clean(body.agencyName, 120);
  // Which agency they are joining, from the link they followed. No slug means
  // the portal's own, which is what /signup has always meant.
  const joining = clean(body.agency, 64);

  if (!isValidEmail(email)) return badRequest('Enter a valid email address.');
  if (password.length < 10) return badRequest('Password must be at least 10 characters.');
  if (!firstName || !lastName) return badRequest('First and last name are required.');

  const agency = joining
    ? await getAgencyBySlug(env, joining)
    : await houseAgency(env);
  // A closed door is a closed door. Said plainly rather than filed as pending,
  // because an advisor who signs up and hears nothing assumes it worked.
  if (joining && (!agency || !agency.join_open)) {
    return badRequest('That agency is not taking signups at the moment.');
  }

  if (await db.emailExists(env, email)) {
    // Do not confirm or deny that an address is registered.
    return json({ ok: true, status: 'pending' });
  }

  const user = await db.createUser(env, {
    agencyId: agency ? agency.id : null,
    email,
    passwordHash: await hashPassword(password),
    firstName,
    lastName,
    phone,
    agencyName,
    role: 'advisor',
    status: 'pending',
  });

  await db.logActivity(env, user.id, 'account.signup', `${firstName} ${lastName} requested access`);

  // Notifications must not block the signup response.
  await Promise.allSettled([
    sendAdvisorPendingEmail(env, user),
    sendAdminNewSignupEmail(env, user),
  ]);

  return json({ ok: true, status: 'pending' });
}

// ---------------------------------------------------------------------------
// Sign in and out
// ---------------------------------------------------------------------------
export async function handleLogin(request, env) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = String(body.password || '');
  if (!email || !password) return badRequest('Email and password are required.');

  const row = await db.getUserForLogin(env, email);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!row || !ok) return json({ error: 'Email or password is incorrect.' }, 401);

  if (row.status === 'pending') {
    return json({ error: 'Your account is still awaiting approval.', status: 'pending' }, 403);
  }
  if (row.status !== 'active') {
    return json({ error: 'This account has been suspended.', status: row.status }, 403);
  }
  // Said at the door as well as behind it. Letting somebody sign in and then
  // refusing every screen reads as a broken portal rather than an ended trial.
  const expired = await trialOver(env, row);
  if (expired) return json({ error: expired, status: 'trial_ended' }, 403);

  // The second step. A right password is not yet a session: with two-step
  // sign-in on, or required and not yet set up, the person gets a challenge to
  // answer and no cookie. A failure to look this up refuses the sign-in rather
  // than waving it through, because the alternative is password-only access for
  // exactly the people who turned this on.
  let gate;
  try {
    gate = await secondStepGate(request, env, row);
  } catch (e) {
    console.error('mfa gate', e);
    return json({ error: 'Sign-in is not available right now. Try again in a minute.' }, 503);
  }
  if (gate) return json(gate, 200);

  return finishLogin(env, row, {});
}

/**
 * What stands between a right password and a session, or null for nothing.
 * A browser that was told to remember itself skips the code, never the password.
 */
async function secondStepGate(request, env, row) {
  if (await mfaOn(env, row.id)) {
    if (await deviceTrusted(env, row.id, parseCookies(request)[TRUST_COOKIE])) return null;
    return {
      mfaRequired: true, kind: 'login',
      challenge: await createChallenge(env, row.id, 'login'),
      maskedEmail: maskEmail(row.email),
      trustDays: trustDays(env),
    };
  }
  // Required from the set date. Only enforced where setup can actually be
  // offered: with no key to seal a secret, locking people out would be the
  // portal's fault and not theirs.
  if (mfaRequired(env) && mfaReady(env)) {
    return {
      mfaRequired: true, kind: 'enrol',
      challenge: await createChallenge(env, row.id, 'enrol'),
      maskedEmail: maskEmail(row.email),
      trustDays: trustDays(env),
    };
  }
  return null;
}

function maskEmail(email) {
  const [name, host] = String(email).split('@');
  if (!host) return '';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(1, name.length - 2))}@${host}`;
}

/** The session, the cookie, and the log line. Shared by every way of finishing a sign-in. */
async function finishLogin(env, row, { trust, label, how }) {
  const token = randomToken(32);
  await db.createSession(env, row.id, await sha256Hex(token), sessionTtlSeconds(env));
  await db.setLastLogin(env, row.id);
  await db.logActivity(env, row.id, 'account.login', how ? `Signed in (${how})` : 'Signed in');

  const headers = [cookieHeader(SESSION_COOKIE, token, { maxAge: sessionTtlSeconds(env) })];
  if (trust) {
    const dev = await rememberDevice(env, row.id, label);
    headers.push(cookieHeader(TRUST_COOKIE, dev.token, { maxAge: dev.maxAge }));
  }
  return jsonWithCookies(
    { ok: true, user: publicUser(row), redirect: row.role === 'admin' ? '/admin/' : '/app/' },
    headers
  );
}

function jsonWithCookies(obj, cookies, status = 200) {
  const res = json(obj, status);
  const out = new Response(res.body, res);
  for (const c of cookies) out.headers.append('Set-Cookie', c);
  return out;
}

function browserLabel(request) {
  const ua = request.headers.get('User-Agent') || '';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'A browser';
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${br} on ${os}` : os;
}

/** Look up the challenge a sign-in page is holding, with the person it belongs to. */
async function challengeAndUser(request, env, body, kind) {
  const challenge = await getChallenge(env, body.challenge);
  if (!challenge || challenge.kind !== kind) return { error: json({ error: 'That sign-in has timed out. Start again.', expired: true }, 401) };
  const row = await db.getUserById(env, challenge.user_id);
  if (!row || row.status !== 'active') return { error: json({ error: 'That sign-in has timed out. Start again.', expired: true }, 401) };
  return { challenge, row };
}

/** Send a code to the account's address, for somebody without their phone. */
export async function handleMfaEmail(request, env) {
  const body = await readJson(request);
  const { challenge, row, error } = await challengeAndUser(request, env, body, 'login');
  if (error) return error;
  const code = await newEmailCode(env, challenge);
  if (!code) return json({ error: 'Too many codes have been sent. Use a backup code, or start again later.' }, 429);
  await sendMfaCodeEmail(env, row, code);
  return json({ ok: true, maskedEmail: maskEmail(row.email) });
}

/** The second step for somebody who has two-step sign-in on. */
export async function handleMfaVerify(request, env) {
  const body = await readJson(request);
  const { challenge, row, error } = await challengeAndUser(request, env, body, 'login');
  if (error) return error;

  let how = null;
  if (body.method === 'email') {
    if (await checkEmailCode(env, challenge, body.code)) how = 'emailed code';
  } else {
    const kind = await checkSecondStep(env, row.id, body.code);
    if (kind === 'app') how = 'authenticator app';
    if (kind === 'backup') how = 'backup code';
  }
  if (!how) {
    const alive = await failAttempt(env, challenge);
    return json({
      error: alive ? 'That code is not right. Check it and try again.'
        : 'Too many wrong codes. Sign in again to get a new try.',
      expired: !alive,
    }, 401);
  }
  await dropChallenge(env, challenge.id);
  return finishLogin(env, row, { trust: Boolean(body.trust), label: browserLabel(request), how });
}

/** Required but not set up: make the secret, before any session exists. */
export async function handleMfaEnrolStart(request, env) {
  const body = await readJson(request);
  const { row, error } = await challengeAndUser(request, env, body, 'enrol');
  if (error) return error;
  try {
    return json({ ok: true, ...(await beginSetup(env, row)) });
  } catch (e) {
    return badRequest(e.message);
  }
}

/** The first code from the phone. Switches it on, shows the backup codes, and signs in. */
export async function handleMfaEnrolConfirm(request, env) {
  const body = await readJson(request);
  const { challenge, row, error } = await challengeAndUser(request, env, body, 'enrol');
  if (error) return error;
  const codes = await confirmSetup(env, row.id, body.code);
  if (!codes) {
    const alive = await failAttempt(env, challenge);
    return json({ error: alive ? 'That code is not right. Check it and try again.' : 'Too many wrong codes. Sign in again.', expired: !alive }, 401);
  }
  await dropChallenge(env, challenge.id);
  const res = await finishLogin(env, row, { trust: Boolean(body.trust), label: browserLabel(request), how: 'two-step setup' });
  const data = await res.json();
  return jsonWithCookies({ ...data, backupCodes: codes }, res.headers.getSetCookie());
}

export async function handleLogout(request, env) {
  const token = parseCookies(request)[SESSION_COOKIE];
  if (token) await db.deleteSession(env, await sha256Hex(token));
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookieHeader(SESSION_COOKIE) });
}

export async function handleMe(request, env) {
  const user = await getCurrentUser(request, env);
  if (!user) return json({ user: null }, 200);
  // `actingAs` is what the shell reads to put a banner across every page. It
  // has to be impossible to forget whose account you are working in, because
  // the whole point is that the portal behaves as though you are them.
  return json({
    user: publicUser(user),
    actingAs: user.acting_as
      ? { user: publicUser(user), admin: realUserOf(user) }
      : null,
  });
}

export async function handleUpdateProfile(request, env) {
  const { user, response } = await requireUser(request, env);
  if (response) return response;
  const body = await readJson(request);
  // Undefined when the request never mentioned it, so the save leaves it
  // alone. The same rule the switches below already had, and for the same
  // reason: this page sends the whole profile with every tick, and the server
  // must not depend on the next caller doing that too.
  const said = (key, max) => (body[key] === undefined ? undefined : clean(body[key], max));
  const timezone = said('timezone', 64);
  if (timezone && !validZone(timezone)) return badRequest('That time zone is not one this knows.');
  const updated = await db.updateUserProfile(env, user.id, {
    timezone,
    firstName: said('firstName', 80),
    lastName: said('lastName', 80),
    phone: said('phone', 40),
    agencyName: said('agencyName', 120),
    // Both go on a client invoice. Several states require the registration
    // number on one, which is a reason to have somewhere to put it and not a
    // reason to invent one when it is blank.
    agencyAddress: said('agencyAddress', 200),
    sellerOfTravel: said('sellerOfTravel', 80),
    notifyEmail: said('notifyEmail', 254),
    // Undefined rather than false when it is absent, for exactly the reason
    // written below about the call list. The Settings page sends the name
    // fields plus the one switch that was clicked, so reading a missing
    // switch as "off" let ticking one of them turn this one off.
    autoRemindClients: body.autoRemindClients === undefined ? undefined
      : (body.autoRemindClients === true || body.autoRemindClients === 'on'),
    // Undefined rather than false when it is absent, so a save that never
    // heard of this switch leaves it where the advisor put it.
    weeklyCallList: body.weeklyCallList === undefined ? undefined
      : (body.weeklyCallList === true || body.weeklyCallList === 'on'),
    taskDigest: body.taskDigest === undefined ? undefined
      : (body.taskDigest === true || body.taskDigest === 'on'),
    alertsFeed: body.alertsFeed === undefined ? undefined
      : (body.alertsFeed === true || body.alertsFeed === 'on'),
    pushAlerts: body.pushAlerts === undefined ? undefined
      : (body.pushAlerts === true || body.pushAlerts === 'on'),
    chatToasts: body.chatToasts === undefined ? undefined
      : (body.chatToasts === true || body.chatToasts === 'on'),
  });
  return json({ ok: true, user: publicUser(updated) });
}

export async function handleChangePassword(request, env) {
  const { user, response } = await requireUser(request, env);
  if (response) return response;
  const body = await readJson(request);
  const current = String(body.currentPassword || '');
  const next = String(body.newPassword || '');
  if (next.length < 10) return badRequest('New password must be at least 10 characters.');

  const row = await db.getUserForLogin(env, user.email);
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    return badRequest('Current password is incorrect.');
  }

  await db.setUserPassword(env, user.id, await hashPassword(next));

  // Drop every existing session, then immediately issue a fresh one for the
  // device that made the change. Anyone signed in elsewhere is logged out,
  // which is the point, but the person who just changed their own password
  // does not get thrown out of the app they are standing in. Signing them out
  // too adds no security and turns a mistyped password into a lockout.
  await db.deleteUserSessions(env, user.id);
  // A remembered browser was trusted on the old password's say-so.
  await forgetAllDevices(env, user.id);
  const token = randomToken(32);
  await db.createSession(env, user.id, await sha256Hex(token), sessionTtlSeconds(env));

  await db.logActivity(env, user.id, 'account.password', 'Changed password');
  return json(
    { ok: true },
    200,
    { 'Set-Cookie': cookieHeader(SESSION_COOKIE, token, { maxAge: sessionTtlSeconds(env) }) }
  );
}

// ---------------------------------------------------------------------------
// Password reset
// ---------------------------------------------------------------------------
export async function handleForgot(request, env) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  // Always the same answer, so this cannot be used to enumerate addresses.
  const answer = json({ ok: true });
  if (!isValidEmail(email)) return answer;

  const row = await db.getUserForLogin(env, email);
  if (!row || row.status === 'suspended') return answer;

  const token = randomToken(32);
  await db.createResetToken(env, row.id, await sha256Hex(token), resetTtlSeconds(env));
  await sendPasswordResetEmail(env, row, token);
  return answer;
}

export async function handleReset(request, env) {
  const body = await readJson(request);
  const token = String(body.token || '');
  const password = String(body.password || '');
  if (!token) return badRequest('This reset link is invalid.');
  if (password.length < 10) return badRequest('Password must be at least 10 characters.');

  const userId = await db.consumeResetToken(env, await sha256Hex(token));
  if (!userId) return badRequest('This reset link has expired or already been used.');

  await db.setUserPassword(env, userId, await hashPassword(password));
  await db.deleteUserSessions(env, userId);
  await forgetAllDevices(env, userId);
  await db.logActivity(env, userId, 'account.password', 'Reset password');
  return json({ ok: true });
}

export { publicUser };
