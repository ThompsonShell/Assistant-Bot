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
2. **Claude API kaliti** (console.anthropic.com, to'lov har so'rov uchun, Pro obunadan alohida): `.env` ga `ANTHROPIC_API_KEY` yozing va deploy'da `y` deng. Model `wrangler.toml` dagi `CLAUDE_MODEL` (hozir `claude-sonnet-5-6`). Arzonroq: `claude-haiku-5-5`. Taxminiy narx (o'lchanmagan, narxlar jadvalidan hisoblangan): Sonnet 5.6 ~1 centga yaqin har javob, Haiku 5.5 ~0.05 cent.

Kalit bo'lmasa va `[ai]` o'chirilsa, bot buyruqlarni ishlatadi, suhbatga esa "AI ulanmagan" deydi.

## O'rnatish (bitta buyruq)

`wrangler login` qilgan **o'z kompyuteringizda**. **Node 22.19 yoki yangiroq** kerak (`node -v`).

Avval Python botni to'xtating (lokal: Ctrl+C; serverda: `docker compose down`). Keyin:

```bash
cd Assistant-Bot && git pull && cd cloudflare && npm install && npm run deploy
```

Skript (`scripts/deploy.mjs`) o'zi:

1. Cloudflare login'ni tekshiradi.
2. `../.env` dan **faqat** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `ANTHROPIC_API_KEY` ni o'qiydi (yo'q bo'lsa yashirin so'raydi). Qiymatlar ekranga chiqmaydi va diskka yozilmaydi.
3. D1 bazasini yaratadi (bor bo'lsa qayta ishlatadi), jadvallarni qo'llaydi. Migratsiya uchun `Y` deb javob bering.
4. Worker'ni joylaydi, secret'larni yuklaydi, `WEBHOOK_SECRET` ni o'zi tasodifiy yaratadi.
5. `/health` ni tekshiradi va **so'ragandan keyin** Telegram webhook'ni ulaydi.

Savollar:
- *"ANTHROPIC_API_KEY topildi (PULLIK API)..."*: `N` bossangiz bepul Workers AI ishlaydi.
- *"... webhook'ni hozir ulaymi?"*: Python bot to'xtagan bo'lsa `y`.

Akkauntda hali `workers.dev` subdomain bo'lmasa, wrangler nom tanlashni so'raydi. Skriptni qayta ishga tushirish xavfsiz (kod yangilanganda ham shu buyruq).

Oxirida Telegram'da `/start` yozing, so'ng `/word hello - salom`, `/review`, `/add Test ertaga`, oddiy matn. Ertalabki xabar 08:00 da keladi (zona `DISPLAY_TIMEZONE`, `wrangler.toml` da).

## Orqaga qaytish (Python botga)

```bash
# tokenni shu terminalda bering (qiymat saqlanmaydi):
read -rs TELEGRAM_BOT_TOKEN && export TELEGRAM_BOT_TOKEN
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
npm test          # 36 test: SM-2 (Python bilan), workerd/D1 da to'liq oqim, deploy skripti (soxta wrangler)
npm run typecheck
```

Testlar haqiqiy Cloudflare'ga **ulanmaydi**; Telegram, Anthropic va ob-havo javoblari soxta. Haqiqiy deploy, webhook va Workers AI'ning o'zbekcha sifati sinalmagan.
