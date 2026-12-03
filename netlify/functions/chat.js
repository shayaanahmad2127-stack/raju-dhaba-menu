// Netlify function: /.netlify/functions/chat
// Add ANTHROPIC_API_KEY in Netlify site environment variables; never expose it in browser code.
const MODEL = "claude-haiku-5-5";
const send = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify(body) });
function cleanMenu(list) {
  return (Array.isArray(list) ? list : []).slice(0, 80).reduce((out, i) => {
    if (!i || typeof i.id !== "string" || typeof i.name !== "string") return out;
    const price = Number(i.price);
    if (!Number.isFinite(price) || price < 0 || price > 100000) return out;
    out.push({ id: i.id.slice(0, 12), name: i.name.slice(0, 60), price: Math.round(price), veg: !!i.veg, cat: String(i.cat || "").slice(0, 30), note: String(i.note || "").slice(0, 80), t: String(i.t || "").slice(0, 40) });
    return out;
  }, []);
}
function buildSystem(shop, menu, people) {
  const lines = menu.map(i => `${i.id} | ${i.name} | Rs ${i.price} | ${i.veg ? "veg" : "non-veg"} | ${i.cat}${i.note ? " | " + i.note : ""}${i.t ? " | tags: " + i.t : ""}`).join("\n");
  return `You are a friendly food menu assistant for ${shop}. The group has ${people} people. Recommend only dishes on this menu. Be concise, warm, and reply in English, Hindi, or Hinglish matching the customer. Respect dietary preference, spice and budget. For a group, recommend a balanced selection and sensible share quantities based on group size (rough guide: 1-2 breads per person; curries/starters/rice are shared; scale as appropriate). State that quantities are estimates and appetites vary. Keep the combined price within a requested budget when possible, and give the estimated total when feasible. Never invent dishes, prices, offers, or claim an order is confirmed. Unrelated requests should be redirected politely to the menu.\n\nMENU (id | name | price | type | category | notes):\n${lines}\n\nReturn JSON only: {"reply":"short message","suggest":["menu-id"],"quantities":{"menu-id":2}}. Suggest at most 4 valid menu ids; quantities must be positive whole numbers, appropriate for ${people} people, and only for suggested ids.`;
}
function cleanHistory(list) {
  const out = [];
  (Array.isArray(list) ? list : []).slice(-8).forEach(m => {
    const role = m && m.role === "assistant" ? "assistant" : "user";
    const content = String((m && m.content) || "").slice(0, 400).trim();
    if (!content) return;
    if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += "\n" + content;
    else out.push({ role, content });
  });
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}
function parseModel(text, menu, people) {
  try {
    const raw = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const ids = new Set(menu.map(i => i.id));
    const suggest = (Array.isArray(raw.suggest) ? raw.suggest : []).filter(id => ids.has(id)).filter((id, i, a) => a.indexOf(id) === i).slice(0, 4);
    const quantities = {};
    suggest.forEach(id => {
      const n = Number(raw.quantities && raw.quantities[id]);
      if (Number.isInteger(n) && n > 0) quantities[id] = Math.min(n, Math.max(1, people * 3));
    });
    if (typeof raw.reply === "string" && raw.reply.trim()) return { reply: raw.reply.trim().slice(0, 1000), suggest, quantities };
  } catch (_) {}
  return { reply: "Sorry, I couldn't make a suggestion just now. Please try again or browse the menu.", suggest: [], quantities: {} };
}
exports.handler = async event => {
  if (event.httpMethod !== "POST") return send(405, { error: "Use POST" });
  if (!process.env.ANTHROPIC_API_KEY) return send(500, { error: "ANTHROPIC_API_KEY is not set" });
  let body;
  try { body = JSON.parse(event.body || "{}"); } catch (_) { return send(400, { error: "Bad JSON" }); }
  const menu = cleanMenu(body.menu), messages = cleanHistory(body.messages);
  if (!menu.length) return send(400, { error: "No menu" });
  if (!messages.length) return send(400, { error: "No message" });
  const people = Math.max(1, Math.min(30, parseInt(body.people, 10) || 1));
  const shop = String(body.shop || "the restaurant").replace(/[^\p{L}\p{N} .'&-]/gu, "").slice(0, 60) || "the restaurant";
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 500, system: buildSystem(shop, menu, people), messages })
    });
    if (!response.ok) return send(502, { error: "AI service error", status: response.status });
    const data = await response.json();
    const text = (data.content || []).map(p => p.text || "").join("");
    return send(200, parseModel(text, menu, people));
  } catch (_) { return send(502, { error: "Could not reach the AI service" }); }
};
