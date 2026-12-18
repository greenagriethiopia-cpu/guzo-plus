async function sendTelegramOtp({ chatId, code, purpose = "login", expiresMinutes = 5 }) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }
  if (!chatId) {
    throw new Error("Telegram chat_id is missing");
  }

  const text =
    `Guzo Poplus (${purpose}) verification code: ${code}\n` +
    `Expires in ${expiresMinutes} minutes. Do not share this code.`;

  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: String(chatId),
      text,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.description || "Telegram sendMessage failed");
  }
}

module.exports = { sendTelegramOtp };
