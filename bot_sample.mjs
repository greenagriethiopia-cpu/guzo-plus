const TOKEN = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN;
const API_BASE = "https://guzo-plus-05wo.onrender.com";

if (!TOKEN) {
  console.error("BOT_TOKEN ያስፈልጋል። ምሳሌ: BOT_TOKEN=''9062178191:AAG9uBFLDFcu1aCK-R6Z1e-jQu1fzj42BDQ'node bot_sample.mjs");
  process.exit(1);
}

const TG = `https://api.telegram.org/bot${TOKEN}`;
const carts = new Map();
let offset = 0;

const MENU = {
  doro: { name: "Doro Wot", price: 350 },
  kitfo: { name: "Habesha Kitfo", price: 450 },
  beyaynet: { name: "Beyaynet", price: 220 },
};

async function tg(method, body) {
  const res = await fetch(`${TG}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function handleUpdate(upd) {
  if (upd.message?.text === "/start") {
    const uid = upd.message.from.id;
    carts.set(uid, {
      customer_name: upd.message.from.first_name || "Customer",
      customer_phone: "251923579382",
      pickup: "Habesha Kitfo",
      delivery_address: "Nefas Silk Lafto",
      delivery_fee: 70,
      items: [],
    });

    await tg("sendMessage", {
      chat_id: upd.message.chat.id,
      text: "እንኳን ወደ ጉዞ ፖፕለስ (ምግብ ዴሊቨሪ) በደህና መጡ! ምግብ ይምረጡ፦",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Doro Wot - 350 ብር", callback_data: "add_doro" }],
          [{ text: "Habesha Kitfo - 450 ብር", callback_data: "add_kitfo" }],
          [{ text: "Beyaynet - 220 ብር", callback_data: "add_beyaynet" }],
          [{ text: "✅ ትዕዛዝ አረጋግጥ", callback_data: "checkout" }],
        ],
      },
    });
    return;
  }

  if (upd.callback_query) {
    const cq = upd.callback_query;
    const uid = cq.from.id;
    const chatId = cq.message.chat.id;
    const state = carts.get(uid);

    if (!state) {
      await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "እባክዎ /start ይበሉ" });
      return;
    }

    if (cq.data.startsWith("add_")) {
      const key = cq.data.replace("add_", "");
      const menuItem = MENU[key];
      if (!menuItem) return;

      const found = state.items.find((i) => i.name === menuItem.name);
      if (found) found.qty += 1;
      else state.items.push({ name: menuItem.name, qty: 1, price: menuItem.price });

      await tg("answerCallbackQuery", {
        callback_query_id: cq.id,
        text: `${menuItem.name} ተጨምሯል`,
      });
      return;
    }

    if (cq.data === "checkout") {
      if (state.items.length === 0) {
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id,
          text: "ቅርጫቱ ባዶ ነው",
        });
        return;
      }

      await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "ትዕዛዝ እየተላከ ነው..." });

      const res = await fetch(`${API_BASE}/api/orders/food`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customer_name: state.customer_name,
          customer_phone: state.customer_phone,
          pickup: state.pickup,
          delivery_address: state.delivery_address,
          items: state.items,
          delivery_fee: state.delivery_fee,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        await tg("sendMessage", {
          chat_id: chatId,
          text: `ትዕዛዝ አልተሳካም (${res.status}): ${data.error || "ስህተት"}`,
        });
        return;
      }

      const subtotal = state.items.reduce((s, i) => s + i.qty * i.price, 0);
      const total = subtotal + Number(state.delivery_fee || 0);
      state.items = [];

      await tg("sendMessage", {
        chat_id: chatId,
        text:
          `🎉 ትዕዛዝዎ ተመዝግቧል!\n` +
          `ID: #${data.order?.id}\n` +
          `ሁኔታ: ${data.order?.status || "pending"}\n` +
          `ድምር: ${total} ብር`,
      });
    }
  }
}

async function poll() {
  console.log("Guzo Poplus bot polling started...");
  while (true) {
    try {
      const res = await fetch(`${TG}/getUpdates?timeout=25&offset=${offset}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.result)) {
        for (const upd of data.result) {
          offset = upd.update_id + 1;
          await handleUpdate(upd);
        }
      }
    } catch (err) {
      console.error("POLL_ERR:", err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

poll();
