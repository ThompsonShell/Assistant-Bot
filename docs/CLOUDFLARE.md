# Cloudflare Workers'ga o'rnatish (bepul, 24/7, polling'siz)

Bu `cloudflare/` papkasidagi **alohida TypeScript versiya**: Telegram xabarlarni webhook orqali Workerga yuboradi, ma'lumotlar D1 (SQLite) da, eslatmalar Cron Trigger orqali ishlaydi. Server kerak emas, karta kerak emas.

> Python bot (`backend/`) o'zgarmagan va tayyor. Ikkalasini **bir vaqtda ishlatmang**: bir token uchun faqat bitta usul (webhook yoki polling) faol bo'ladi.

## Nima bor va nima yo'q

| Imkoniyat | Cloudflare versiya |
|---|---|
| `/start /menu` tugmali menyu | bor |
| So'z qo'shish, `/review` (SM-2, Python bot bilan bir xil natija: 500+ ketma-ketlik bilan solishtirilgan) | bor |
| `/add /tasks /done` vazifalar (`bugun`, `ertaga`, `YYYY-MM-DD`) | bor |
| `/diary` matnli kundalik, `/stats` | bor |
| Claude bilan suhbat + `/remember` xotira + chat tarixi | bor (API kalit yoki bepul Workers AI) |
| 08:00 ertalabki xabar (ob-havo + kiyim + vazifalar + so'zlar) | bor |
| 09/14/20 so'z eslatmasi, 21:00 kundalik eslatmasi | bor (soatlar `wrangler.toml` da) |
| GitHub bildirishnomalari | **yo'q** (keyingi bosqich) |
| Jira, yangiliklar kartalari, kanal kuzatuvi | **yo'q** |
| Qog'oz kundalik rasmi (vision), maqola o'qish | **yo'q** (rasm yuborsangiz bot buni aytadi) |
| Claude **Pro obunasi** orqali suhbat | **mumkin emas** (Worker'da `claude` CLI ishlamaydi) |

## Claude haqida halol ma'lumot

Pro obunangiz faqat `claude` dasturi orqali ishlaydi, Cloudflare'da u yo'q. Ikki yo'l bor:

1. **Bepul:** hech narsa qo'shmang. Bot Cloudflare Workers AI'ga o'tadi (kuniga 10 000 Neuron bepul). Model kichik (Llama 3.1 8B), o'zbek tilida sifati Claude'dan ancha past bo'lishi mumkin. Men uni o'zbekcha bilan sinab ko'rmaganman.
2. **Claude API kaliti** (console.anthropic.com, to'lov har so'rov uchun, Pro obunadan alohida): `wrangler secret put ANTHROPIC_API_KEY`. Model `wrangler.toml` dagi `CLAUDE_MODEL` (hozir `claude-sonnet-5-6`). Arzonroq: `claude-haiku-5-5`. Taxminiy narx (o'lchanmagan, narxlar jadvalidan hisoblangan): Sonnet 5.6 ~1 centga yaqin har javob, Haiku 5.5 ~0.05 cent.

Kalit bo'lmasa va `[ai]` o'chirilsa, bot buyruqlarni ishlatadi, suhbatga esa "AI ulanmagan" deydi.

## O'rnatish (taxminan 15 daqiqa)

Hammasi **o'z kompyuteringizda** (Node 20+). Tokenlarni chatga yubormang: ular faqat terminalda.

```bash
cd Assistant-Bot/cloudflare
npm install
npx wrangler login          # brauzer ochiladi, Cloudflare akkauntingizga kiring (bepul akkaunt)
```

**1. Ma'lumotlar bazasi (D1)**

```bash
npx wrangler d1 create assistant-bot
```

Chiqqan `database_id` ni `wrangler.toml` dagi `REPLACE_WITH_D1_DATABASE_ID` o'rniga qo'ying (bu maxfiy emas, identifikator), keyin:

```bash
npx wrangler d1 migrations apply assistant-bot --remote
```

**2. Maxfiy qiymatlar (secret).** Har biri so'raganda kiritiladi, ekranda ko'rinmaydi:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN      # BotFather tokeni (hozirgi .env dagi TELEGRAM_BOT_TOKEN)
npx wrangler secret put OWNER_CHAT_ID           # sizning chat id (hozirgi .env dagi TELEGRAM_CHAT_ID)
openssl rand -hex 24                            # tasodifiy parol hosil qiladi, uni nusxalang
npx wrangler secret put WEBHOOK_SECRET          # shu parolni kiriting
# ixtiyoriy, pullik Claude uchun:
npx wrangler secret put ANTHROPIC_API_KEY
```

**3. Joylash**

```bash
npx wrangler deploy
```

Oxirida `https://assistant-bot.<sizning-nom>.workers.dev` manzili chiqadi. `…/health` ni brauzerda oching: `ok` ko'rinishi kerak.

**4. Python botni to'xtating, so'ng webhook'ni ulang.** Birinchi navbatda lokal/serverdagi polling botni o'chiring (Ctrl+C yoki `docker compose down`). Keyin shu terminalda (qiymatlar faqat shu sessiyada qoladi):

```bash
export TELEGRAM_BOT_TOKEN='...'     # xuddi shu token
export WEBHOOK_SECRET='...'         # 2-qadamdagi xuddi shu parol
export WORKER_URL='https://assistant-bot.<sizning-nom>.workers.dev'
node scripts/set-webhook.mjs
```

"Webhook o'rnatildi" chiqsa, Telegram'da botga `/start` yozing.

**5. Tekshirish:** `/word hello - salom`, `/review`, `/add Test ertaga`, `/tasks`, oddiy matn (suhbat). Ertalab 08:00 da xabar kelishi kerak (Toshkent vaqti; zona `DISPLAY_TIMEZONE` da).

## Orqaga qaytish (Python botga)

```bash
node scripts/set-webhook.mjs --delete    # webhook'ni o'chiradi
```

So'ng Python botni qayta yoqing (`./scripts/run-local.sh`). Holatni ko'rish: `node scripts/set-webhook.mjs --info`.

## Eski ma'lumotlar

Python botdagi so'zlar, vazifalar va kundalik bu versiyaga **ko'chirilmaydi** (alohida baza). Cloudflare versiyasi toza boshlanadi. Kerak bo'lsa eksport skriptini keyin yozamiz.

## Bepul tarif chegaralari (qidiruv natijalari, rasmiy sahifalar bilan tekshirilmagan)

- Worker: kuniga 100 000 so'rov, har chaqiruvga 10 ms CPU (kutish CPU hisoblanmaydi), Cron Trigger 5 ta gacha. Bizda bitta (har soat).
- D1: 500 MB gacha baza, kuniga 5 mln o'qish va 100 000 yozish qatori; limitdan oshsa so'rovlar xato beradi (shaxsiy bot uchun bu miqdorlarga yaqinlashmaydi).
- Real CPU sarfi **o'lchanmagan** (Miniflare buni ko'rsatmaydi). Agar `wrangler tail` da "exceeded CPU" chiqsa, bizga xabar bering.

## Sinov

```bash
cd cloudflare
npm test          # 30 test: SM-2 Python bilan solishtirish + haqiqiy workerd/D1 da to'liq oqim
npm run typecheck
```

Testlar haqiqiy Cloudflare'ga **ulanmaydi**; Telegram, Anthropic va ob-havo javoblari soxta. Haqiqiy deploy, webhook va Workers AI'ning o'zbekcha sifati sinalmagan.
