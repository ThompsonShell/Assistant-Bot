# Botni serverga o'rnatish (deploy)

Maqsad: bot noutbukingiz o'chiq bo'lganda ham 24/7 ishlasin (08:00 ob-havo, kundalik eslatmalari, GitHub xabarlari).

## Avval bilib qo'ying

- **Men serverga ulana olmayman va hisob yarata olmayman.** Quyidagi qadamlarni siz bajarasiz; tayyorlab qo'yilgan fayllar bilan bu taxminan 10 ta buyruq. Xato chiqsa, xabarini menga tashlang.
- **Docker imij hali yig'ib ko'rilmagan.** Men ishlagan muhitda Docker ishlamadi. Tekshirilgan narsalar: compose fayli to'g'ri o'qiladi, ilova serverdagi sozlamalar bilan ishga tushadi va baza yaratadi, Claude CLI versiyasi (2.1.328) npm'da mavjud. Birinchi `build` da xato chiqishi mumkin.
- **Bepul tariflar haqida ma'lumotim tekshirilmagan.** Rasmiy sahifalarni o'qiy olmadim (ochilmadi). Pastdagi jadval mening xotiramdan (2026-yil o'rtalarigacha), ro'yxatdan o'tishdan oldin rasmiy sahifadan tekshiring.

## 1. Qaysi server?

Bot faqat **tashqariga** ulanadi (Telegram, GitHub, Jira, Claude), shuning uchun serverda hech qanday port ochish shart emas. Kerak: doim yoqilgan Linux (Ubuntu 22.04/24.04), kamida 1 GB xotira, 10 GB disk.

| Variant | Narx | Eslatma (xotiradan, tekshiring) |
|---|---|---|
| **Uy kompyuteri, eski noutbuk, Raspberry Pi** | haqiqatan bepul | Doim yoqilgan va internetga ulangan bo'lishi kerak. Ubuntu + shu qo'llanma. Eng sodda va karta kerak emas |
| **Oracle Cloud "Always Free"** | bepul VM bor | Ro'yxatdan o'tishda xalqaro Visa/Mastercard so'ralishi mumkin (Uzcard/Humo ishlamasligi mumkin). "Out of capacity" xatosi ko'p uchraydi. Bo'sh turgan bepul mashinalarni Oracle qaytarib olishi mumkin deb yozilgan |
| **Google Cloud e2-micro "Always Free"** | bepul (AQSh hududida) | Hisob va karta kerak. Xotira juda kam (1 GB), swap kerak |
| Render / Railway / Fly.io | odatda bepul emas yoki uxlab qoladi | Doim ishlaydigan bot uchun mos emas deb eslayman. Tavsiya qilmayman |
| Arzon pullik VPS (Hetzner va b.) | taxminan 4-5 € / oy | Eng ishonchli yo'l, agar bepul variant chiqmasa |

Mening tavsiyam: **1) uy mashinasi bo'lsa, shu, 2) bo'lmasa Oracle, 3) bo'lmasa arzon pullik VPS.** Fayllar har qanday Ubuntu serverda bir xil ishlaydi.

## 2. Noutbukda tayyorgarlik

1. **Eski botni to'xtating.** Bitta Telegram token bilan faqat bitta bot ishlashi kerak, aks holda Telegram xabarlarni ikkalasiga navbatma-navbat beradi (loglarda `409 Conflict` chiqadi).
   ```bash
   pkill -f 'uvicorn app.main'
   ```
2. Claude obunasi uchun tokenni noutbukda oling (tokenni chatga **tashlamang**):
   ```bash
   claude setup-token
   ```
3. Yangi maxfiy kalit yarating (`APP_SECRET_KEY` uchun):
   ```bash
   openssl rand -hex 32
   ```
4. Tayyor turishi kerak: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `GITHUB_TOKEN`, Jira qiymatlari (bo'lsa).

## 3. Serverga kirish

Server yaratgach, **SSH kalit** bilan kiring (parol bilan emas):
```bash
ssh FOYDALANUVCHI@SERVER_IP
```

## 4. Birinchi sozlash (serverda, bir marta)

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/ThompsonShell/Assistant-Bot.git
cd Assistant-Bot
./deploy/setup-ubuntu.sh
```
Skript Docker'ni o'rnatadi (rasmiy `get.docker.com` skripti orqali) va xotira kam bo'lsa swap yaratadi. Tugagach serverdan **chiqib, qayta kiring** (docker guruhi ishlashi uchun).

Sozlamalar faylini yarating:
```bash
cd Assistant-Bot
cp deploy/server.env.example .env
chmod 600 .env
nano .env
```
To'ldiring: `APP_SECRET_KEY`, `ADMIN_PASSWORD`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `CLAUDE_CODE_OAUTH_TOKEN`, `GITHUB_TOKEN` va kerak bo'lsa Jira. Qiymatlarda `$` belgisi bo'lmasin. Bu fayl faqat serverda turadi, gitga tushmaydi.

## 5. Ishga tushirish

```bash
docker compose -f docker-compose.prod.yml up -d --build
```
Birinchi marta 5-10 daqiqa oladi (kam xotirali serverda ko'proq). Agar `Killed` chiqsa, xotira yetmagan: swap borligini tekshiring (`free -h`).

## 6. Tekshirish

```bash
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail 50 app
```
Logda `telegram bot thread started` va `scheduler started` bo'lishi kerak. Keyin:
```bash
docker compose -f docker-compose.prod.yml exec app claude --version
```
Telegram'da: `/start`, keyin `/jira status` (xabar oxirida `🤖 Jarayon … ishga tushgan …` qatori **hozirgi vaqtni** ko'rsatishi kerak) va oddiy "salom". Shundan keyin noutbukdagi botni qayta ishga tushirmang.

## 7. Noutbukdagi ma'lumotlarni ko'chirish (ixtiyoriy)

Yangi bot bo'sh bazadan boshlanadi. So'zlar, kundalik, vazifalar va xotira saqlanib qolishi uchun (noutbukdagi bot **to'xtatilgan** bo'lsin; bazani `.env` dagi `DATABASE_URL` yo'q qilmagan bo'lsa, odatda `backend/lifeos.db`):

Noutbukda:
```bash
scp backend/lifeos.db FOYDALANUVCHI@SERVER_IP:~/lifeos.db
scp -r backend/data/diary_photos FOYDALANUVCHI@SERVER_IP:~/diary_photos   # rasmlar bo'lsa
```
Serverda:
```bash
chmod 644 ~/lifeos.db && chmod -R a+rX ~/diary_photos
docker compose -f docker-compose.prod.yml stop app
docker compose -f docker-compose.prod.yml run --rm --no-deps -v ~/lifeos.db:/import/lifeos.db:ro app cp /import/lifeos.db /data/lifeos.db
docker compose -f docker-compose.prod.yml run --rm --no-deps -v ~/diary_photos:/import/photos:ro app cp -r /import/photos /data/diary_photos
docker compose -f docker-compose.prod.yml up -d
rm -rf ~/lifeos.db ~/diary_photos     # ichida shaxsiy ma'lumot: ishlashiga ishonch hosil qilgach o'chiring
```

## 8. Yangilash

Kodda o'zgarish bo'lganda (serverda):
```bash
cd Assistant-Bot
git pull origin main
docker compose -f docker-compose.prod.yml up -d --build
```
Ma'lumotlar `botdata` volume'da turadi, yangilashda yo'qolmaydi. Yangi versiya yoqmasa: `git checkout <eski-commit>` va yana `up -d --build`.

## 9. Zaxira nusxa

```bash
./deploy/backup.sh
```
Baza va rasmlarni `~/backups` ga saqlaydi (oxirgi 7 ta, faqat sizga o'qiladigan). Har kuni avtomatik: `crontab -e` ga
```
0 3 * * * /home/FOYDALANUVCHI/Assistant-Bot/deploy/backup.sh >> /home/FOYDALANUVCHI/backup.log 2>&1
```
Vaqti-vaqti bilan nusxani o'z kompyuteringizga yuklab oling: `scp FOYDALANUVCHI@SERVER_IP:~/backups/assistant-bot-*.tar.gz .` (server o'chib ketsa, faqat serverdagi nusxa yetarli emas).

## 10. Veb-panel (ixtiyoriy)

Panel internetga ochiq emas, faqat serverning o'zida. Noutbukdan SSH tunnel orqali:
```bash
ssh -L 8000:localhost:8000 FOYDALANUVCHI@SERVER_IP
```
keyin brauzerda `http://localhost:8000`.

## 11. Muammolar

| Belgi | Sabab va yechim |
|---|---|
| Bot javob bermaydi | `docker compose -f docker-compose.prod.yml logs --tail 50 app`. Tokenlarni `.env` da tekshiring |
| Loglarda `409 Conflict` | Boshqa joyda (noutbukda) shu token bilan bot ishlayapti. Uni to'xtating |
| `permission denied` (docker) | Serverdan chiqib qayta kiring yoki vaqtincha `sudo docker ...` |
| Build vaqtida `Killed` | Xotira yetmadi. `free -h` da swap bormi? `./deploy/setup-ubuntu.sh` ni qayta ishga tushiring |
| Claude javob bermaydi | `exec app claude --version` ishlayaptimi? `CLAUDE_CODE_OAUTH_TOKEN` to'g'rimi (`claude setup-token` ni qaytadan bajaring)? |
| Jira "ulanmagan" | `docker compose -f docker-compose.prod.yml exec app python -m app.integrations.jira_diag` sababini aytadi |
| Eslatmalar noto'g'ri vaqtda | `.env` da `DISPLAY_TIMEZONE=Asia/Tashkent` |
| `/ready` "degraded" | Redis ishlamayapti. Bot ishlayveradi, faqat veb-panelga kirish buziladi: `docker compose ... restart redis` |

## 12. Xavfsizlik

- Serverga faqat **SSH kalit** bilan kiring, parolli kirishni o'chiring.
- Hamma maxfiy narsa faqat serverdagi `.env` da (`chmod 600`). Repo **ochiq (public)**, shuning uchun hech qachon gitga tushirmang.
- `CLAUDE_CODE_OAUTH_TOKEN` serverda turadi: serverga kirgan odam obunangizdan foydalana oladi. Shubha bo'lsa, tokenni claude.ai dan bekor qilib, yangisini oling.
- Obuna tokenini serverdagi bot uchun ishlatish Anthropic tomonidan "kulrang zona" (README'ga qarang). Pullik API kalit rasmiy yo'l: `.env` da `ANTHROPIC_API_KEY` va `docker-compose.prod.yml` da `INSTALL_CLAUDE_CLI: "0"`.
- Zaxira nusxalarda shaxsiy kundalik bor: ularni ham ehtiyot qiling.

## 13. To'xtatish va o'chirish

```bash
docker compose -f docker-compose.prod.yml stop          # vaqtincha to'xtatish
docker compose -f docker-compose.prod.yml down          # konteynerlarni o'chirish (ma'lumotlar qoladi)
docker compose -f docker-compose.prod.yml down -v       # ma'lumotlar bilan birga HAMMASINI o'chirish
```
