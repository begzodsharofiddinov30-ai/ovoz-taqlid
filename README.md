# 🎤 Ovoz taqlid — ko'p o'yinchili 3D o'yin

Umumiy monitorda (kompyuter yoki televizor) 3D konsert sahnasi ko'rinadi. O'yinchilar telefonlari bilan QR kodni skanerlab kiradi, telefon esa mikrofon va pult bo'lib xizmat qiladi. Monitor asl ovozni qo'yadi, o'yinchilar uni navbat bilan takrorlaydi, server esa har bir yozuvni avtomatik baholaydi (0–100).

- 2–4 o'yinchi, har kim o'zi uchun o'ynaydi
- Hamma bosqich (kutish zali, raund, natijalar, shohsupa) bitta 3D sahnada o'tadi
- Telefonda hech narsa o'rnatish shart emas, brauzer yetarli

---

## 📁 Papka tuzilmasi

```
ovoz-taqlid/
├── server.js                 # Express + Socket.io server, HTTP/HTTPS
├── config.js                 # BARCHA sozlamalar (vaqtlar, raundlar, baholash og'irliklari)
├── scoring.js                # Baholash: pitch (pitchy) + DTW, RMS, ritm, tembr
├── package.json
├── render.yaml               # Render.com Blueprint (bitta bosishda joylash)
├── .env.example              # Muhit o'zgaruvchilari namunasi (lokal uchun)
├── src/
│   ├── room.js               # Xona: o'yinchilar, navbat, raundlar, taymerlar
│   ├── bots.js               # Botlar: avtomatik navbat va taqlid
│   ├── sounds.js             # sounds.json'ni o'qish, yozish vaqti, test rejimi
│   └── audioDuration.js      # mp3/wav uzunligini fayldan aniqlash
├── scripts/
│   ├── make-cert.js          # Lokal HTTPS uchun self-signed sertifikat
│   ├── test-scoring.js       # Baholashni test ovozlari bilan tekshirish
│   ├── analyze-sounds.js     # sounds.json dagi haqiqiy ovozlarni tahlil qilish
│   └── extract-thumbs.js     # VRM ichidagi rasmni thumbs/ ga chiqarish (npm run thumbs)
└── public/
    ├── host.html             # Monitor sahifasi (/host)
    ├── join.html             # Telefon sahifasi (/join/KOD)
    ├── css/host.css, css/phone.css
    ├── models/
    │   ├── personaj_1.vrm … personaj_4.vrm   # 4 ta anime personaj (VRM 0.x, ~15 MB)
    │   ├── LITSENZIYA.txt    # manba va litsenziya (CC0) — «Mualliflar» shu yerdan olinadi
    │   └── thumbs/personaj_N.png             # telefon uchun 256×256 rasmlar
    ├── sounds/
    │   ├── sounds.json       # OVOZLAR RO'YXATI (18 ta anime ovozi; bo'sh bo'lsa → test rejimi)
    │   ├── ovoz_50.mp3 … ovoz_67.mp3
    │   └── sounds.example.json
    └── js/
        ├── common/
        │   ├── characterMeta.js # 4 ta personaj: nom, rang, model, rasm (Three.js'siz)
        │   ├── characters.js # Zaxira: low-poly geometrik personajlar (VRM yuklanmasa)
        │   ├── testSounds.js # 5 ta sun'iy test ovozi
        │   └── audioUtils.js # qayta namunalash, PCM
        ├── host/
        │   ├── main.js       # Socket hodisalari → 3D sahna
        │   ├── stage.js      # Sahna, yorug'lik, ekran, mikrofon, shohsupa, kamera
        │   ├── screen.js     # Sahnadagi katta 3D ekran (matn, QR, to'lqin, ball)
        │   ├── actors.js     # Personaj harakatlari (yurish, sakrash...) + 3D ism yorlig'i
        │   ├── vrmLoader.js  # VRM modellarni bir marta, fonda yuklash (foiz bilan)
        │   ├── vrmAvatar.js  # Yuz ifodalari, ko'z qisish, og'iz harakati
        │   ├── animations.js # Suyak animatsiyalari: idle, yurish, sakrash, raqs...
        │   ├── confetti.js   # Konfetti (InstancedMesh)
        │   ├── audio.js      # Ovozni yuklash/ijro, asl ovozni serverga yuborish
        │   └── tween.js      # Kichik animatsiya kutubxonasi
        └── phone/
            ├── main.js       # Telefon oqimi (kirish, navbat, natija)
            └── recorder.js   # Mikrofon, MediaRecorder, ovoz darajasi
```

---

## ⚙️ O'rnatish

Kerak: **Node.js 20 yoki undan yangi** ([nodejs.org](https://nodejs.org)).

```bash
cd ovoz-taqlid
npm install
```

## ▶️ 1. Lokal ishga tushirish

Server ikki rejimda ishlaydi — bu `USE_LOCAL_HTTPS` muhit o'zgaruvchisi bilan tanlanadi:

| `USE_LOCAL_HTTPS` | Rejim | Qayerda |
|---|---|---|
| `true` | HTTPS, self-signed sertifikat | Lokal tarmoqda telefonlar bilan o'ynash |
| berilmagan / `false` | Oddiy HTTP | Render (HTTPS'ni Render o'zi beradi), ngrok, kompyuterda sinash |

Sozlamalarni har safar yozmaslik uchun `.env` fayl yarating (u git'ga kirmaydi):

```bash
cp .env.example .env
# .env ichida: USE_LOCAL_HTTPS=true
```

### 1-usul: lokal tarmoqda HTTPS bilan (tavsiya etiladi)

Telefonda mikrofon **faqat HTTPS** sahifada ishlaydi.

```bash
# macOS / Linux
USE_LOCAL_HTTPS=true npm start

# Windows (PowerShell)
$env:USE_LOCAL_HTTPS="true"; npm start

# yoki .env faylida USE_LOCAL_HTTPS=true bo'lsa — shunchaki:
npm start
```

Sertifikat (`certs/key.pem`, `certs/cert.pem`) birinchi ishga tushishda avtomatik yaratiladi. Uni yaratib bo'lmasa, server xato bermaydi — oddiy HTTP'da ishga tushadi va konsolda ogohlantiradi. Kompyuter IP manzili o'zgarsa, sertifikatni yangilang: `npm run cert`.

Konsolda shunga o'xshash yozuv chiqadi:

```
Rejim:           HTTPS (lokal, self-signed)  ·  port 3000
Shu kompyuterda: https://localhost:3000/host
Lokal tarmoq:    https://192.168.1.39:3000/host
```

1. Kompyuter va telefonlar **bitta Wi-Fi** tarmog'ida bo'lsin.
2. Monitorda `/host` sahifasini **Google Chrome**'da oching (Safari self-signed sertifikatni ko'pincha ochmaydi) → **«O'yin xonasini ochish»**.
3. Telefon bilan QR kodni skanerlang. QR ichida kompyuterning tarmoqdagi IP manzili bo'ladi.
4. Self-signed sertifikat sababli brauzer ogohlantirish chiqaradi — bu normal:
   - **Chrome (kompyuter/Android):** «Advanced / Дополнительно» → «Proceed / Перейти на сайт». Tugma bo'lmasa, sahifada klaviaturadan `thisisunsafe` deb tering.
   - **iPhone Safari:** «Show Details / Подробнее» → «visit this website / посетить веб-сайт».
5. Ism yozing, personaj tanlang, mikrofonga ruxsat bering — tayyor!

### 2-usul: ngrok orqali (ogohlantirishsiz haqiqiy HTTPS)

```bash
npm start                 # oddiy HTTP, 3000-port (USE_LOCAL_HTTPS bermang)
ngrok http 3000           # boshqa terminalda
```

ngrok bergan manzilni oching: `https://xxxx.ngrok-free.app/host`. QR kod avtomatik shu domen bilan yaratiladi (yoki `.env` da `PUBLIC_URL=https://xxxx.ngrok-free.app` deb belgilang). Telefonlar istalgan tarmoqdan, hatto mobil internetdan ham kira oladi.

### QR kod manzili qanday aniqlanadi

1. `PUBLIC_URL` — berilgan bo'lsa, doim shu ishlatiladi;
2. `RENDER_EXTERNAL_URL` — Render buni o'zi beradi (masalan `https://ovoz-taqlid.onrender.com`);
3. lokal tarmoq IP manzili va port (`https://192.168.x.x:3000`). Monitor ngrok kabi tashqi domen orqali ochilgan bo'lsa — o'sha domen.

Kodda hech qanday manzil qattiq yozilmagan: brauzer serverga `io()` bilan aynan sahifa ochilgan domen orqali ulanadi.

---

## 🎮 O'yin qanday o'tadi

1. Monitor xona yaratadi (masalan **AB12**) va 3D ekranda QR kod + kodni ko'rsatadi.
2. O'yinchilar QR orqali kiradi (ko'pi bilan 4 kishi, 5-chiga «Xona to'lgan» chiqadi). Personajlar sahnaga sakrab chiqadi.
3. Kamida 2 kishi bo'lgach, **«Boshlash»** monitorda va birinchi kirgan o'yinchi (👑) telefonida faollashadi. Raundlar soni monitorda tanlanadi (standart 5; ko'pi bilan ovozlar soni — hozir 17).
4. Har raund: asl ovoz 2 marta qo'yiladi → navbat tartibi tasodifiy → navbatdagi personaj mikrofonga chiqadi.
5. Navbatdagi o'yinchi **«Yozish»** ni bosadi → 3-2-1 → yozuv (oldinroq «To'xtatish» mumkin). Yozish vaqti ovozga moslanadi: **asl ovoz uzunligi + 2 soniya**, kamida 4, ko'pi bilan 10 soniya. Qolgan vaqt telefonda ham, monitorda ham chiziq va soniya bilan ko'rsatiladi.
6. O'yinchining yozuvi monitor karnayidan **qayta eshittiriladi** (personaj og'zi ovozga mos harakatlanadi). O'chirish: `config.js` → `game.playbackRecordings: false`.
7. Ball monitorda katta raqam bilan chiqadi: ≥75 — personaj xursand bo'lib sakraydi + konfetti, 40–74 — jilmayib bosh irg'aydi va qo'l silkitadi, <40 — xafa bo'lib orqaga o'tirib qoladi.
8. Oxirida g'olib 1-o'rinli shohsupaga chiqib raqsga tushadi; **«Qayta o'ynash»** tugmasi paydo bo'ladi.

---

## 👧 Personajlar (VRM)

4 ta anime personaj: **Shino, Bibi, Vita, Viktoriya** (`public/models/personaj_1..4.vrm`, VRoid Project, CC0). Har bir personajni faqat bitta o'yinchi tanlay oladi: telefonda band personaj xira bo'lib, ustida «Band» yozuvi turadi.

- **Telefon** og'ir modelni yuklamaydi, faqat `thumbs/` dagi kichik rasmlarni ko'rsatadi. Rasmlar VRM ichidan olinadi: `npm run thumbs`.
- **Monitor** sahifa ochilishi bilan 4 ta modelni fonda yuklay boshlaydi (pastki chapda foiz ko'rinadi). Har bir model bir marta yuklanadi va brauzer keshida saqlanadi (`Cache-Control: immutable`). Model fayli almashtirilsa, `public/js/common/characterMeta.js` dagi `MODEL_VERSION` ni oshiring.
- Model yuklanmasa, o'rniga eski geometrik personaj (mushuk, jo'ja, robot, arvoh) chiqadi.
- Animatsiyalar kod orqali beriladi (`animations.js`): nafas olish, mikrofonga yurish, sakrash, bosh irg'ash, yiqilish, g'olib raqsi. Holatlar orasida 0.3 s silliq o'tish bor.
- Yuz: har 2–5 soniyada ko'z qisadi. Yozish paytida og'iz telefon ovoz kuchiga mos ochiladi (sekundiga ~20 marta yangilanadi). Asl ovoz qo'yilganda personajlar mikrofon tomonga qarab tinglaydi.
- Personaj yangi qo'shish: `.vrm` faylni `public/models/` ga qo'ying, `characterMeta.js` va `src/room.js` dagi `CHARACTER_IDS` ga qo'shing, `npm run thumbs` ni ishga tushiring.

**Qoidalar:**
- Navbatdagi o'yinchi 20 soniya ichida «Yozish» ni bosmasa — navbati o'tkazib yuboriladi va 0 ball oladi.
- O'yinchi uzilib qayta kirsa (sahifani yangilasa ham), o'z joyi va ballariga qaytadi (ID `localStorage`'da saqlanadi).
- Monitor sahifasi yopilsa, xona o'chadi va telefonlarda «O'yin tugadi» chiqadi.

---

## 🤖 Botlar (yolg'iz sinash uchun)

O'yinni bir o'zingiz sinab ko'rish uchun xonaga botlar qo'shish mumkin:

1. Monitorda xonani oching, telefoningiz bilan QR orqali kiring — siz boshlovchi (👑) bo'lasiz.
2. **«🤖 + Bot qo'shish»** tugmasini bosing — u **telefoningizda** (boshlovchida) ham, **monitor panelida** ham bor. «− Bot» oxirgi botni olib tashlaydi.
3. Masalan, 2 ta bot qo'shsangiz — 3 kishilik o'yin bo'ladi. **«Boshlash»** ni bosing.

Botlar o'z navbatida o'zi «yozadi»: monitorda mikrofonga chiqadi, og'zi ovozga mos harakatlanadi. Bot asl ovozni o'z mahorati darajasida buzib takrorlaydi va bu yozuv odamlarniki kabi `scoring.js` orqali baholanadi (odatda 25–65 ball atrofida; shovqinli ovozlarda ba'zan butunlay adashib 0 oladi). Botlar boshlovchi bo'lmaydi, joy faqat kutish zalida qo'shiladi va xonadagi 4 o'rinni egallaydi.

---

## 🔊 Ovoz qo'shish

Hozir `public/sounds/` da **18 ta mashhur anime ovozi** bor (`ovoz_50.mp3` … `ovoz_67.mp3`), shuning uchun test rejimi o'chiq. 5 soniyadan uzun ovozlar monitorda 1 marta, qolganlari 2 marta qo'yiladi; raundlar soni eng ko'pi 18 ta, bir o'yinda ovoz takrorlanmaydi. Agar `sounds.json` bo'sh (`[]`) bo'lsa yoki undagi birorta fayl ham topilmasa, o'yin avtomatik **TEST REJIMIGA** o'tadi: 5 ta sun'iy ovoz, monitorda «TEST REJIMI» belgisi.

Haqiqiy ovoz qo'shish uchun **kodni o'zgartirish shart emas**:

1. Faylni `public/sounds/` papkasiga tashlang (masalan `nani.mp3`).
2. `public/sounds/sounds.json` ga bitta qator qo'shing:

```json
[
  { "id": "nani", "title": "Nani?!", "file": "nani.mp3", "duration": 2.4 }
]
```

| Maydon  | Majburiy | Ma'nosi |
|---------|----------|---------|
| `id`    | ha       | Noyob nom (lotin harflari, bo'shliqsiz) |
| `title` | ha       | Monitorda ko'rinadigan nom |
| `file`  | ha       | `public/sounds/` ichidagi fayl nomi |
| `duration` | yo'q  | Ovoz uzunligi (soniya). Yozish vaqti = `duration + 2` (4..10 s). Yozilmasa — server mp3/wav fayldan o'zi aniqlaydi (ogg/m4a uchun — monitor dekodlagan ovozdan) |
| `start` | yo'q     | Boshlanish soniyasi (uzun fayldan bir qismini olish uchun) |
| `end`   | yo'q     | Tugash soniyasi |

- Formatlar: **.mp3, .wav, .ogg, .m4a**.
- Ro'yxatda kamida bitta yaroqli ovoz bo'lsa, test ovozlari avtomatik ishlatilmaydi.
- Har o'yinda ovozlar tasodifiy tanlanadi va bir o'yinda takrorlanmaydi. Ovozlar raundlar sonidan kam bo'lsa, raundlar soni ovozlar soniga tushiriladi.
- Ro'yxat har o'yin boshida qayta o'qiladi — serverni qayta ishga tushirish shart emas. Server ishga tushganda `sounds.json` dagi fayllar tekshiriladi va topilmaganlari logga yoziladi.
- Kesh: audio URL'iga fayl mazmunidan olingan versiya qo'shiladi (`ovoz_50.mp3?v=3-…`: to'plam versiyasi `game.soundsVersion` + fayl xeshi), `sounds.json` keshlanmaydi — fayl almashsa, brauzer eski ovozni ishlatmaydi.
- Yaxshi baholanishi uchun parchalar **1–8 soniya** bo'lsin: yozish vaqti eng ko'pi 10 s (8 + 2). Uzunroq ovozdan ko'pi bilan 12 soniya ishlatiladi.
- Baholashda uzunlik farqi asl ovozning **haqiqiy** uzunligi (boshi/oxiridagi jimliksiz) bilan solishtiriladi.
- Ovozlarni tekshirish: `npm run analyze:sounds` — har bir ovozni baholash moduli bilan tahlil qiladi (uzunlik, yozish vaqti, ohang va balandlik konturlari, o'zaro o'xshashlik jadvali). MP3 dekodlash uchun macOS'da o'rnatilgan `afconvert` yoki `ffmpeg` kerak (faqat shu skript uchun).
- Telefondagi «ohang chizig'i» uchun konturlar: `npm run build:contours` — har bir ovozning ohangi (Hz) va ovoz kuchi (RMS) har 20 ms da `public/sounds/contours/<id>.json` ga yoziladi. Server ishga tushganda kontur yo'q yoki eskirgan bo'lsa, skript o'zi fonda ishlaydi (`afconvert` yoki `ffmpeg` kerak — shuning uchun yangi ovoz qo'shgach konturlarni lokalda hisoblab, ular bilan birga commit qiling).
- Fayl topilmasa yoki format noto'g'ri bo'lsa, server konsolda ogohlantiradi va uni o'tkazib yuboradi. `sounds.json` to'g'ri JSON bo'lishi kerak (oxirgi qatordan keyin vergul qo'ymang).

Namuna: `public/sounds/sounds.example.json`.

---

## 🧮 Baholash qanday ishlaydi (`scoring.js`)

1. Ikkala ovozning boshidagi va oxiridagi jimlik kesiladi, balandlik normallashtiriladi.
2. Jimlik yoki juda qisqa ovoz → **0 ball**; juda past ovoz → jarima.
3. Taqqoslanadi:
   - **Ohang konturi (40%)** — `pitchy` bilan har 16 ms da ohang aniqlanadi, kontur DTW bilan solishtiriladi. Kalitdan mustaqil: erkak kishi ayol ovozini bir oktava past taqlid qilsa ham ball oladi.
   - **Ovoz kuchi o'zgarishi (30%)** — RMS envelope, DTW bilan.
   - **Ritm va uzunlik (20%)** — davomiylik, bo'laklar soni, vaqt bo'yicha naqsh.
   - **Tembr (10%)** — mel-spektral profil va spektral markaz.
4. Natija 0–100 oralig'iga keltiriladi.

Og'irliklar va chegaralar `config.js` dagi `scoring` bo'limida o'zgartiriladi. Masalan, ohangni muhimroq qilish:

```js
weights: { pitch: 0.55, energy: 0.25, rhythm: 0.15, timbre: 0.05 },
```

Ballar juda qattiq yoki yumshoq tuyulsa — `curve: { min, max }` ni o'zgartiring (`min` ni oshirsangiz qattiqroq bo'ladi).

Tekshirish: `npm run test:scoring` — test ovozlari bilan jadval chiqaradi (bir xil ovoz ≈100, boshqa ovoz past, jimlik 0).

**Telefondan yozuv qanday keladi:** telefon `MediaRecorder` bilan yozadi (Android Chrome — `audio/webm`, iPhone Safari — `audio/mp4`). Formatlar farqi telefonning o'zida hal qilinadi: yozuv `decodeAudioData` bilan dekodlanib, 16 kHz mono PCM ko'rinishida serverga yuboriladi. Shuning uchun serverga ffmpeg kerak emas. Dekodlash ishlamasa, parallel yig'ilgan xom PCM ishlatiladi.

---

## 📱 Telefon talablari

- **Android:** Chrome (yangi versiya).
- **iPhone/iPad:** Safari, iOS 14.3 yoki yangiroq (MediaRecorder shundan boshlab bor).
- Sahifa HTTPS orqali ochilishi shart (localhost bundan mustasno).

**Mikrofon ruxsati berilmagan bo'lsa:**
- **iPhone:** manzil satridagi «aA» → «Veb-sayt sozlamalari» → «Mikrofon» → «Ruxsat berish». Yoki *Sozlamalar → Safari → Mikrofon*.
- **Android:** manzil satridagi 🔒 → «Ruxsatlar» → «Mikrofon» → «Ruxsat berish». Telefon sozlamalarida Chrome'ga mikrofon ruxsati yoqilganini ham tekshiring.
- So'ng sahifani yangilang — o'yinchi o'z joyiga qaytadi.

Telefon sahifasi bu ko'rsatmalarni o'zi ham chiqaradi.

---

## 🛠 Sozlamalar (`config.js`)

| Sozlama | Standart | Ma'nosi |
|---------|----------|---------|
| `game.defaultRounds` | 5 | Raundlar soni (monitorda ham tanlanadi) |
| `game.maxPlayers` | 4 | Xonadagi eng ko'p o'yinchi |
| `game.listenTimes` | 2 | Asl ovoz necha marta qo'yiladi |
| `game.recordPadSeconds` | 2 | Yozish vaqti = ovoz uzunligi + shu soniya |
| `game.minRecordSeconds` / `maxRecordSeconds` | 4 / 10 | Yozish vaqti chegaralari |
| `game.recordSeconds` | 5 | Zaxira yozish vaqti (uzunlik aniqlanmasa) |
| `game.turnTimeoutSeconds` | 20 | «Yozish» bosilishini kutish vaqti |
| `scoring.weights` | 40/30/20/10 | Baholash og'irliklari |

Muhit o'zgaruvchilari (`.env.example` ga qarang):

| O'zgaruvchi | Ma'nosi |
|---|---|
| `PORT` | Server porti (standart 3000; Render o'zi beradi) |
| `USE_LOCAL_HTTPS` | `true` — lokal self-signed HTTPS; boshqa holda oddiy HTTP |
| `PUBLIC_URL` | QR ichidagi tashqi manzilni majburan belgilash |
| `RENDER_EXTERNAL_URL` | Render o'zi beradi, qo'lda yozish shart emas |

Holat tekshiruvi: `GET /health` → `200 OK`.

---

## 📤 2. GitHub'ga yuklash

[github.com/new](https://github.com/new) da yangi bo'sh repozitoriy yarating (masalan `ovoz-taqlid`), keyin loyiha papkasida:

```bash
git init
git add .
git commit -m "Ovoz taqlid o'yini"
git branch -M main
git remote add origin https://github.com/<foydalanuvchi>/ovoz-taqlid.git
git push -u origin main
```

`.gitignore` tufayli `node_modules`, `.env` va sertifikatlar (`certs/`, `*.pem`, `*.key`, `*.crt`) yuklanmaydi. `public/sounds/` papkasi va `sounds.json` esa **yuklanadi** — shuning uchun ovozlar ham Render'ga boradi.

---

## ☁️ 3. Render'ga joylash

Render HTTPS va WebSocket'ni o'zi beradi. Server u yerda oddiy HTTP rejimida ishlaydi (`USE_LOCAL_HTTPS` **bermang**), `PORT` ni Render o'zi beradi, QR manzili esa `RENDER_EXTERNAL_URL` dan avtomatik olinadi.

### A) Blueprint orqali (eng oson)

1. [dashboard.render.com](https://dashboard.render.com) → **New +** → **Blueprint**.
2. GitHub hisobingizni ulang va `ovoz-taqlid` repozitoriyini tanlang.
3. Render `render.yaml` ni o'qiydi: web service, `npm install`, `npm start`, health check `/health`, bepul (Free) tarif, Node 20, Frankfurt mintaqasi (O'zbekistonga eng yaqin). **Apply** ni bosing.
4. 2–4 daqiqadan keyin xizmat «Live» bo'ladi. Monitorda oching: `https://<xizmat-nomi>.onrender.com/host`.

### B) Qo'lda — Web Service orqali

1. **New +** → **Web Service** → repozitoriyni tanlang.
2. Sozlamalar:
   - **Language / Runtime:** Node
   - **Branch:** `main`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** Free
   - **Region:** Frankfurt (EU Central)
3. **Advanced** → **Health Check Path:** `/health`.
4. Muhit o'zgaruvchilari shart emas. O'z domeningiz bo'lsa, `PUBLIC_URL=https://sizning-domen.uz` qo'shing.
5. **Create Web Service** → «Live» bo'lgach `https://<nom>.onrender.com/host` ni oching.

### ⚠️ Faqat bitta instance

Xonalar va ballar **server xotirasida** saqlanadi. Shuning uchun Render'da **faqat 1 ta instance** ishlating (Scaling bo'limida instance sonini oshirmang, autoscaling yoqmang). Aks holda telefon va monitor turli nusxalarga tushib qolib, xona «topilmaydi». Server qayta ishga tushsa (deploy, uyqu), ketayotgan o'yinlar o'chadi — shuning uchun o'yin paytida push qilmang.

---

## 🔄 4. Yangi ovoz qo'shib qayta joylash

1. Ovoz faylini `public/sounds/` ga tashlang va `sounds.json` ga qator qo'shing (qarang: [Ovoz qo'shish](#-ovoz-qoshish)).
2. Avval lokalda tekshiring: `npm run analyze:sounds` (hamma ovoz tahlil qilinishi kerak), so'ng `npm start` → monitorda «TEST REJIMI» belgisi yo'qligini ko'ring.
3. Yuklang:

```bash
git add public/sounds
git commit -m "Yangi ovozlar qo'shildi"
git push
```

Render push'ni ko'rib, avtomatik qayta joylaydi (`autoDeploy: true`). 2–3 daqiqadan keyin monitor sahifasini yangilang.

> Fayllar hajmi: GitHub bitta faylni 100 MB gacha qabul qiladi, lekin qisqa parchalar (1–5 s, bir necha yuz KB) yetarli.

---

## 😴 5. Bepul tarifda server uxlab qoladi

Render'ning bepul tarifida server **15 daqiqa ishlatilmasa uxlaydi**. Keyingi birinchi ochilish **~30–60 soniya** davom etadi.

- **O'yindan 1–2 daqiqa oldin** monitorda `/host` sahifasini ochib qo'ying — server uyg'onadi.
- Monitor sahifasi ochiq turgan paytda server uxlamaydi (doimiy WebSocket ulanishi bor).
- Server uxlasa yoki qayta ishga tushsa, xona yo'qoladi — monitorda yangi xona ochilib, QR'ni qayta skanerlash kerak bo'ladi.
- Uyg'otib turish kerak bo'lsa, pullik tarifga o'ting yoki tashqi monitoring xizmati bilan `/health` ga har 10 daqiqada so'rov yuboring.

### Uzilishlar

- **Telefon** uzilsa, Socket.io avtomatik qayta ulanadi va o'yinchi o'z joyiga, ballariga qaytadi. Sahifani yangilasa ham shunday bo'ladi, chunki ID `localStorage` da saqlanadi.
- **Monitor** qisqa uzilsa (Wi-Fi uzilishi), xona 15 soniya saqlanib turadi va monitor o'sha xonaga qaytadi. Monitor sahifasi **yopilsa**, xona darhol o'chadi va telefonlarda «O'yin tugadi» chiqadi.

---

## ❓ Muammolar

| Muammo | Yechim |
|--------|--------|
| Render'da sahifa uzoq ochiladi | Bepul tarifda server uxlagan — 30–60 s kuting (5-bo'lim) |
| Telefon QR'dan sahifani ocholmaydi | Telefon va kompyuter bitta Wi-Fi'da ekanini tekshiring; kompyuter brandmaueri 3000-portni bloklamasin |
| «Mikrofon ishlamaydi», HTTPS haqida xabar | Sahifa `https://` bilan ochilishi kerak: `USE_LOCAL_HTTPS=true npm start`, ngrok yoki Render |
| Monitorda ovoz chiqmaydi | Boshida «O'yin xonasini ochish» tugmasini bosish shart (brauzer cheklovi); karnay ovozini tekshiring |
| Hammaga past ball | Telefonni og'izga 20–30 sm yaqin tuting, balandroq gapiring; `config.js` da `curve.min` ni kamaytiring |
| Ovoz «yuklanmadi» deb o'tkazib yuborildi | Fayl nomi `sounds.json` dagi `file` bilan aynan mos kelishini va formatni tekshiring |
| Monitorda FPS past | Brauzerda apparat tezlatish (hardware acceleration) yoqilganini tekshiring |

Kamera rakurslarini tekshirish: `/host?debug=1` oching va 1–7 tugmalarini bosing.
