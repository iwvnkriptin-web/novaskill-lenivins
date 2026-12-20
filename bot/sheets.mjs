import { fetchJson } from './http.mjs';
import { normalizeEmail } from './validation.mjs';

// The host supplies a refreshed OAuth access token from a protected credential mechanism.
export function createGoogleSheetsTransport({ getAccessToken, fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  return async ({ method, url, body }) => {
    try {
      const target = new URL(url);
      if (target.origin !== 'https://sheets.googleapis.com' ||
          !target.pathname.startsWith('/v4/spreadsheets/') || !['GET', 'POST'].includes(method)) throw new Error();
      const token = await getAccessToken();
      if (typeof token !== 'string' || !token || /[\r\n]/.test(token)) throw new Error();
      return await fetchJson(fetchImpl, target.href, {
        method, redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      }, timeoutMs);
    } catch {
      throw new Error('Google Sheets request failed.');
    }
  };
}

export function createSheetsRepository({ spreadsheetId, request }) {
  if (typeof spreadsheetId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(spreadsheetId) || typeof request !== 'function') {
    throw new TypeError('Invalid Sheets configuration.');
  }
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;
  const range = encodeURIComponent("'Задача 2'!A:B");
  const valuesUrl = `${base}/values/${range}`;

  async function verifyTarget() {
    const metadata = await request({ method: 'GET', url: `${base}?fields=spreadsheetId,sheets(properties(index,title))` });
    const sheets = metadata?.sheets?.map(sheet => sheet.properties) ?? [];
    if (metadata?.spreadsheetId !== spreadsheetId ||
        !sheets.some(sheet => sheet?.index === 0 && sheet.title === 'Задание №1') ||
        !sheets.some(sheet => sheet?.index === 1 && sheet.title === 'Задача 2')) {
      throw new Error('Unexpected spreadsheet or sheet order.');
    }
  }

  async function readRows() {
    await verifyTarget();
    const result = await request({ method: 'GET', url: `${valuesUrl}?valueRenderOption=UNFORMATTED_VALUE` });
    const rows = result?.values ?? [];
    if (!Array.isArray(rows) || rows[0]?.[0] !== 'Email' || !['update_id', 'Update ID'].includes(rows[0]?.[1])) {
      throw new Error('The target sheet must have Email and update_id headers.');
    }
    return rows;
  }

  function validId(id) {
    return (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) ||
      (typeof id === 'string' && /^(0|[1-9]\d*)$/.test(id));
  }

  return {
    async preflight() {
      await readRows();
      return { targetVerified: true };
    },
    async findByUpdateId(updateId) {
      if (!validId(updateId)) throw new TypeError('Invalid update ID.');
      const matches = (await readRows()).slice(1).filter(row => String(row?.[1]) === String(updateId));
      if (matches.length > 1 || (matches.length && typeof matches[0][0] !== 'string')) {
        throw new Error('Ambiguous update ID in target sheet.');
      }
      return matches.length ? { email: matches[0][0], updateId: String(matches[0][1]) } : null;
    },
    async appendEmail({ email, updateId }) {
      if (typeof email !== 'string' || normalizeEmail(email) !== email || !validId(updateId)) throw new TypeError('Invalid email record.');
      await readRows();
      const result = await request({
        method: 'POST', url: `${valuesUrl}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        body: { majorDimension: 'ROWS', values: [[email, String(updateId)]] }
      });
      if (result?.updates?.updatedRows !== 1) throw new Error('Sheets did not confirm one appended row.');
    }
  };
}
