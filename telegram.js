export async function tg(env, method, body = {}) {
  const token = String(env?.BOT_TOKEN || "").trim();
  if (!token) {
    const missing = {
      ok: false,
      error_code: 500,
      description: "BOT_TOKEN secret is missing from this Worker's runtime environment.",
    };
    console.log("telegram", method, missing.description);
    return missing;
  }

  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({
    ok: false,
    error_code: res.status,
    description: "Telegram returned a non-JSON response.",
  }));
  if (!json.ok) {
    console.log("telegram", method, json.error_code || res.status, json.description || "Unknown Telegram API error");
  }
  return json;
}

let cachedUsername = "";

export async function botUsername(env) {
  if (cachedUsername) return cachedUsername;
  const me = await tg(env, "getMe", {});
  cachedUsername = me.result?.username || "";
  return cachedUsername;
}
