# Istoriyalar va Chat — API, socket va push shartnomasi (mobil jamoa uchun)

Server: `study-track-server`. Uch prefiks:

| Prefiks | Nima | Kim ishlatadi |
|---|---|---|
| `/api/social/*` | istoriyalar, media yuklash, shikoyatlar | xodimlar; o'quvchi va ota-ona — istoriyani **ko'rish va layk** (§10), o'quvchi — sinf chatiga ovoz/rasm yuklash |
| `/api/chat/*` | suhbatlar va xabarlar | xodimlar + o'quvchi (o'quvchi faqat SINF guruhini) |
| `/api/profile/avatar` | profil rasmi | faqat xodimlar |
| Socket.IO | real vaqt | ikkalasi |

Ma'lumot `platform` schema'sida — ya'ni **butun tarmoq uchun bitta**: xodim
qaysi filialga kirgan bo'lsa ham o'sha lentani va o'sha suhbatlarni ko'radi.

> ⚠️ **Socket — tezlatgich, haqiqat manbai EMAS.** Hodisa yo'qolishi mumkin
> (fon rejimi, tarmoq). Shuning uchun ilova har qayta ulanishda
> `GET /api/chat/sync?since=...` ni **majburiy** chaqiradi. Bu shartnomaning
> eng muhim bandi: usiz suhbatda bo'shliq qoladi.

---

## 1. Sarlavhalar va umumiy javob shakli

| Sarlavha | Majburiy |
|---|---|
| `Authorization: Bearer <access token>` | ha |
| `X-Client: teacher` / `worker` / `student` | ha (login so'rovida ham — kanal seansga yoziladi) |
| `X-Device-Id` | tavsiya etiladi (seans ro'yxati uchun) |

```json
{ "success": true, "data": { } }
{ "success": true, "items": [ ], "pagination": { "nextCursor": "…", "hasMore": true } }
{ "success": true, "data": [ ], "pagination": { "page": 1, "limit": 30, "total": 90, "totalPages": 3, "hasNextPage": true, "hasPrevPage": false } }
{ "success": false, "message": "Siz bu suhbatning a'zosi emassiz", "details": { "code": "NOT_MEMBER" } }
```

⚠️ **Ikki xil sahifalash bor va ular aralashmaydi:**
`items` + `pagination.nextCursor` — **kursor** (xabarlar, izohlar, ko'rganlar,
suhbatlar); `data` + `pagination.page` — **sahifa** (xodim qidiruvi,
shikoyatlar). Kursor aynan shu joylarda ishlatiladi, chunki ro'yxat tepasiga
yangi qator qo'shiladi: `page` bilan ikkinchi sahifada xabar takrorlanar yoki
tushib qolardi.

### Xato kodlari (`details.code`)

| Kod | HTTP | Ma'nosi |
|---|---|---|
| `STORY_DAILY_LIMIT` | 429 | bugungi 3 ta istoriya tugadi, `details.resetsAt` da tiklanish vaqti |
| `NOT_MEMBER` | 403 | suhbat a'zosi emassiz |
| `POST_BANNED` | 403 | o'quvchi vaqtincha ovozsiz (`details.until`, `details.reason`) |
| `CONVERSATION_CLOSED` | 403 | suhbat yopilgan (sinf bitirdi) — faqat o'qish |
| `ONLY_STAFF_POST` | 403 | e'lon rejimi: faqat ustozlar yozadi |
| `SLOW_MODE` | 429 | sekin rejim (`details.waitSec`) |
| `RATE_LIMITED` | 429 | daqiqadagi xabar chegarasi (`details.limit`) |
| `CLASS_GROUP_IMMUTABLE` | 403 | sinf guruhidan chiqib bo'lmaydi / a'zolik avtomatik |
| `STAFF_GROUP_IMMUTABLE` | 403 | «MBSI School xodimlari» — a'zolik avtomatik, chiqib bo'lmaydi |
| `LEADERS_GROUP_IMMUTABLE` | 403 | «Rahbarlar» — a'zolik avtomatik, chiqib bo'lmaydi |
| `NIGHT_QUIET` | 403 | o'quvchi 22:00–07:00 (Toshkent) sinf guruhiga yoza olmaydi, `details.until` — ertalabki 07:00 |
| `CHAT_DELETE_DIRECT_ONLY` | 403 | faqat shaxsiy (1:1) chatni o'chirish mumkin |
| `NOT_FOUND` | — | ommaviy o'chirishda: xabar yo'q yoki BOSHQA suhbatda (`details.failed[]`) |
| `FORBIDDEN` | — | ommaviy o'chirishda: begona xabar (`details.failed[]`) |
| `DELETE_WINDOW_EXPIRED` | — | ommaviy o'chirishda: muddat tugagan (`details.failed[]`) |
| `FEED_VIDEO_TOO_LONG` | 400 | lenta videosi 10 daqiqadan uzun (`details.durationMs`) |
| `FEED_VIDEO_UNREADABLE` | 400 | video davomiyligini fayldan o'qib bo'lmadi (MP4/MOV emas) |

⚠️ `details.code` **bo'lmasligi ham mumkin** (oddiy validatsiya xatolari) —
ilova `message` ni ko'rsatadi, `code` ni esa faqat maxsus oyna uchun o'qiydi.

### Odam kartochkasi — javobning HAR joyida AYNI

```json
{
  "id": "6730…", "firstName": "Ali", "lastName": "Valiyev",
  "fullName": "Ali Valiyev", "role": "teacher",
  "branchId": "6512…", "branchName": "Chilonzor filiali",
  "isArchived": false,
  "avatar": { "url": "https://…/sm.webp", "preset": null, "initials": "AV", "color": 6 }
}
```

`avatar` uchun **bitta vidjet** yoziladi (`SocialAvatar`): `url` bo'lsa rasm,
bo'lmasa `preset` (paketdagi emoji katalogi, masalan `math-03` = 🧮), u ham bo'lmasa
`initials` + `color` (0..7, brend palitrasidan). ⚠️ Noma'lum `preset` kelsa
bosh harflarni ko'rsating — server ro'yxatini kengaytirish eski ilovani
sindirmasligi kerak. ⚠️ Telefon va `username` bu kartochkada **yo'q** va
qo'shilmaydi: u sinf guruhida o'quvchiga ham ko'rinadi.

---

## 2. Media yuklash — 3 qadam

Katta fayl **server orqali o'tmaydi**: ilova to'g'ridan-to'g'ri Spaces'ga
yuklaydi, server faqat ruxsat beradi va keyin tekshiradi.

```
1) POST /api/social/uploads                 → uploadId + imzolangan PUT havolasi
2) PUT <putUrl>  (Spaces'ga, foiz bilan)    → serverni ko'rmaydi
3) POST /api/social/uploads/:id/complete    → server tekshiradi va qayta ishlaydi
4) POST /api/social/stories { uploadId }    → yoki xabar yuborishda
```

### 2.1 `POST /api/social/uploads`

```json
// so'rov
{ "kind": "image", "mime": "image/jpeg", "size": 842113,
  "width": 1080, "height": 1920, "durationMs": null, "purpose": "story" }

// javob (201)
{ "success": true, "data": {
  "uploadId": "6730…",
  "mode": "presigned",
  "putUrl": "https://…?X-Amz-Signature=…",
  "headers": { "Content-Type": "image/jpeg", "x-amz-acl": "private" },
  "thumbPutUrl": null, "thumbHeaders": null,
  "multipartUrl": null,
  "expiresIn": 600
} }
```

⚠️ **`headers` AYNAN qaytganidek yuborilsin** — ular imzo ichida. Boshqa
`Content-Type` bilan yuborilsa Spaces 403 beradi.

⚠️ **`mode` ni ilova TAXMIN QILMAYDI, server aytadi.**
`"presigned"` → `putUrl` ga `PUT`. `"multipart"` → lokal dev muhiti, fayl
`multipartUrl` ga `POST` (multipart, maydon nomi `file`) yuboriladi. Javob
shakli ikkalasida bir xil, ya'ni oqim bitta.

⚠️ **VIDEO uchun `thumbPutUrl` ham keladi** — ilova kadr-rasmni (WebP) o'sha
havolaga yuklaydi. Server videoni **siqmaydi va kadr olmaydi** (ffmpeg yo'q):
siqish ilovada (720p, ~2 Mbit/s), kadr ham ilovada. Kadr yuborilmasa video
baribir qabul qilinadi, faqat xira oldindan ko'rinish (blurhash) bo'lmaydi.

### 2.2 Chegaralar

| `kind` | MIME | Maksimal hajm | Boshqa | `purpose` |
|---|---|---|---|---|
| `image` | `image/jpeg`, `image/png`, `image/webp` | 10 MB | serverda WebP 1080 px + 320 px thumb + blurhash | `story`, `chat`, `avatar` |
| `video` | `video/mp4` (H.264 + AAC) | 25 MB | ≤ 60 s, 720p, kadr-rasm ilovadan | `story`, `chat` |
| `voice` | `audio/m4a`, `audio/aac`, `audio/ogg` | 5 MB | ≤ 5 daqiqa | `chat` |
| `file` | pdf, doc(x), xls(x), ppt(x), zip | 20 MB | faqat chat, faqat XODIM | `chat` |

⚠️ **HEIC QABUL QILINMAYDI.** Serverdagi `sharp` prebuilt libvips bilan
keladi va unda HEVC yo'q — iPhone rasmi 10 MB yuklangandan keyin qayta
ishlashda yiqilardi. Ilova baribir siqadi (`flutter_image_compress`,
1080 px / 80%) va natijasi JPEG/WebP bo'ladi, shuning uchun bu hech narsani
cheklamaydi; faqat xato **yuklashdan oldin** beriladi.

⚠️ **Video va fayl — faqat xodim.** O'quvchi sinf guruhiga matn, rasm va
ovozli xabar yuboradi.

⚠️ Bir odamda bir vaqtda ko'pi bilan **10 ta tugallanmagan** yuklash
(`409`), 24 soatdan eski biriktirilmaganlar cron bilan o'chiriladi.

### 2.3 `POST /api/social/uploads/:id/complete`

Server `HeadObject` qiladi (hajm + `Content-Type` e'lon qilingan bilan mos
kelishini tekshiradi), rasmni qayta ishlaydi (EXIF/GPS **olib tashlanadi**,
WebP 1080 px, 320 px thumb, blurhash) va media blokini qaytaradi:

```json
{ "success": true, "data": {
  "id": "6730…", "kind": "image", "mime": "image/webp",
  "size": 184221, "width": 1080, "height": 1920, "durationMs": null,
  "blurhash": "LKO2?U%2Tw=w]~RBVZRi};RPxuwH",
  "url": "https://…?X-Amz-Signature=…",
  "thumbUrl": "https://…?X-Amz-Signature=…",
  "expiresIn": 3600
} }
```

⚠️ **IDEMPOTENT**: allaqachon `ready` bo'lsa xato bermaydi, o'sha javobni
qaytaradi. Biriktirilgan (`attached`) fayl esa `409`.

### 2.4 Media havolasi — kesh KALITI `id`, URL EMAS

`url` **imzolangan va muddatli** (`expiresIn`, sukut 1 soat). Ilova
`cached_network_image` da `cacheKey = mediaId` qo'yadi. URL ni kesh kaliti
qilib olsa, bir xil rasm har soatda qaytadan yuklab olinardi.

Havola muddati o'tgan bo'lsa: shu media qaytgan endpointni qayta chaqiring
(lenta, xabarlar tarixi, `sync`) — yangi imzo keladi. Zaxira yo'l:
`GET /api/social/media/:id` (`?thumb=1`) — server orqali, egalik
tekshiruvi bilan (faqat egasi, istoriya uchun xodim, xabar uchun a'zo).

---

## 3. Istoriyalar

### 3.1 `GET /api/social/stories/feed?scope=all|branch`

Muallif bo'yicha **guruhlangan** aktiv (24 soat ichidagi) istoriyalar.
Tartib serverda hal qilinadi: **o'zim birinchi** → ko'rilmaganlar (eng
yangisi tepada) → ko'rilganlar; muallif ichida **eskidan yangiga** (o'qish
tartibi). Ilova tartibni **o'zgartirmaydi**.

```json
{ "success": true, "data": [
  { "author": { /* odam kartochkasi */ },
    "hasUnseen": true,
    "latestAt": "2026-11-26T09:12:04.000Z",
    "stories": [
      { "id": "6730…", "media": { /* §2.3 */ }, "caption": "Bugungi ochiq dars",
        "createdAt": "2026-11-26T08:40:00.000Z",
        "expiresAt": "2026-11-27T08:40:00.000Z",
        "inFeed": true, "seen": false, "liked": false,
        "commentsCount": 3,
        "viewsCount": 24, "likesCount": 8 }
    ] }
] }
```

⚠️ `viewsCount` va `likesCount` **faqat muallifga** keladi (va moderatorga).
Boshqalarda bu maydonlar **umuman yo'q** — `null` emas, **mavjud emas**.
`commentsCount` hammaga keladi. Kichik jamoada "1 layk" kim bosganini
oshkor qilardi, shuning uchun son ham yashirilgan.

⚠️ `inFeed: false` — istoriya 24 soatdan o'tgan va **profilda** turadi
(Telegramdagidek). U o'chirilmaydi; faqat muallif o'chirganda yo'qoladi.

⚠️ Arxivlangan yoki faolsizlantirilgan muallif lentadan **chiqadi**.

### 3.2 Kvota — kamera ochilishidan OLDIN

`GET /api/social/stories/quota` →
`{ "limit": 3, "used": 2, "remaining": 1, "resetsAt": "2026-11-26T19:00:00.000Z" }`

⚠️ `remaining = 0` bo'lsa kamerani **ochmang**: oyna ko'rsatiladi —
«Bugun 3 ta istoriya qo'ydingiz. Ertaga 00:00 dan yana qo'yasiz».
`resetsAt` — **Toshkent yarim tuni** (UTC instant sifatida keladi).

⚠️ **O'CHIRILGAN ISTORIYA HAM HISOBLANADI.** "Qo'y → o'chir → qo'y" bilan
limitni aylanib o'tib bo'lmaydi; o'chirish oynasida shu haqda ogohlantiring.

### 3.3 Yaratish / o'chirish

```
POST   /api/social/stories            { uploadId, caption? }   → 201 { data: story }
DELETE /api/social/stories/:id                                  → { data: { id, deleted } }
GET    /api/social/stories/:id                                  → { data: { …story, author } }
```

429 javobi:
```json
{ "success": false, "message": "Bugun 3 ta istoriya qo'ydingiz — ertaga yana qo'yasiz",
  "details": { "code": "STORY_DAILY_LIMIT", "limit": 3, "used": 3,
               "resetsAt": "2026-11-26T19:00:00.000Z" } }
```
⚠️ Bu javob **boshqa telefondan** qo'yilgan bo'lsa ham keladi — qoralamani
saqlab, aniq xabar ko'rsating.

### 3.4 Ko'rish, layk, izoh

```
POST   /api/social/stories/views          { storyIds: [ … ] }  → 204   (≤ 50 ta)
POST   /api/social/stories/:id/like                            → { liked, likesCount }
DELETE /api/social/stories/:id/like                            → { liked, likesCount }
GET    /api/social/stories/:id/comments?cursor=&limit=         → items (eskidan yangiga)
POST   /api/social/stories/:id/comments   { text }             → 201 { data: comment }
DELETE /api/social/stories/:id/comments/:commentId             → { id, deleted }
GET    /api/social/stories/:id/viewers?cursor=                 → faqat muallif
GET    /api/social/stories/:id/likes?cursor=                   → faqat muallif
```

⚠️ **Ko'rishlar PAKET bilan**: istoriya ≥ 1 sekund ekranda tursa ko'rilgan
deb hisoblanadi, lokal bazaga darhol yoziladi, serverga **2–3 sekundda bir
marta** yoki viewer yopilganda yuboriladi — har kadrda EMAS. Amal
idempotent: qayta yuborilgan paket sanoqchini oshirmaydi.

⚠️ **Muallifning o'z ko'rishi hisoblanmaydi** (server o'zi chiqarib tashlaydi).

⚠️ Tezlik chegaralari: izoh **20/daq**, layk **60/daq**, ko'rish paketi
**30/daq**, yuklash **30/daq** (bir odamga).

### 3.5 Profil istoriyalari

`GET /api/social/users/:userId/stories?cursor=&limit=` →
```json
{ "success": true,
  "author": { /* kartochka */ },
  "storiesCount": 41,
  "items": [ /* story, eng yangisi tepada */ ],
  "pagination": { "nextCursor": "6730…", "hasMore": true } }
```
3 ustunli setka, bosilganda viewer shu istoriyadan ochiladi. Ko'rish bu
yerda ham yoziladi. Statistika (`viewsCount`/`likesCount`) faqat o'z
profilida keladi.

### 3.6 Shikoyat

```
POST /api/social/reports  { targetType: "story"|"story_comment"|"message", targetId, reason }
```
⚠️ Bir odam bir nishonga bir marta; takror yuborish **xato bermaydi**
(`created: false`) — foydalanuvchi uchun natija bir xil.

---

## 4. Chat

### 4.1 Suhbatlar ro'yxati

`GET /api/chat/conversations?cursor=&limit=&archived=false`

```json
{ "success": true,
  "pinned": [ /* to'liq ro'yxat, ≤ 50 */ ],
  "items":  [ /* qolganlari, lastMessageAt bo'yicha */ ],
  "pagination": { "nextCursor": "6730…", "hasMore": true } }
```

⚠️ **Pinlanganlar ALOHIDA blokda** va ular kursorga **kirmaydi**: pinlangan
suhbat eski bo'lishi mumkin, aralashtirilsa ikkinchi sahifada qator
takrorlanar yoki tushib qolardi. Ilova `pinned` ni tepaga, `items` ni
ketidan chizadi.

Suhbat obyekti:
```json
{ "id": "6730…", "type": "direct"|"group"|"class",
  "title": "Matematika 5-A", "partner": { /* 1:1 da kartochka, aks holda null */ },
  "classId": null, "branchId": null, "memberCount": 27,
  "lastSeq": 418, "lastMessageAt": "2026-11-26T09:12:04.000Z",
  "lastPreview": "Ali: bugun uyga vazifa yo'q",
  "unreadCount": 3,
  "onlyStaffPost": false, "slowModeSec": 0, "closedAt": null,
  "myRole": "member"|"admin"|"owner",
  "pinned": false, "archived": false,
  "mutedUntil": null, "postBannedUntil": null }
```
⚠️ `unreadCount = lastSeq − lastReadSeq` (server hisoblaydi) — ilova
xabarlarni sanamaydi.

### 4.2 Suhbat ochish va boshqarish

```
POST   /api/chat/direct                       { userId }            → suhbat (mavjudi yoki yangisi)
POST   /api/chat/groups                       { title, memberIds }  → 201  (ruxsat: chat.groupCreate)
PATCH  /api/chat/conversations/:id            { title?, onlyStaffPost?, slowModeSec? }
GET    /api/chat/conversations/:id/members
POST   /api/chat/conversations/:id/members    { userIds }           → faqat xodimlar guruhi
DELETE /api/chat/conversations/:id/members/:userId
POST   /api/chat/conversations/:id/leave
PATCH  /api/chat/conversations/:id/me         { mutedUntil?, pinned?, archived?, clearHistory? }
POST   /api/chat/conversations/:id/ban        { userId, minutes, reason }  → sinf guruhi, o'quvchini ovozsiz qilish
GET    /api/chat/users?q=&page=&limit=        → yozish uchun xodim qidirish
```
⚠️ `POST /direct`, `POST /groups`, `GET /users` — **o'quvchiga 403**.
⚠️ Sinf guruhida: a'zolik qo'lda o'zgarmaydi (`CLASS_GROUP_IMMUTABLE`),
nom o'zgarmaydi (sinf nomidan keladi), chiqib bo'lmaydi — faqat ovozsiz
qilish (`PATCH …/me { mutedUntil }`).

### 4.3 Xabarlar

```
GET  /api/chat/conversations/:id/messages?beforeSeq=&afterSeq=&limit=50
POST /api/chat/conversations/:id/messages
POST /api/chat/conversations/:id/read      { seq }
GET  /api/chat/messages/:id/readers
PATCH  /api/chat/messages/:id              { text }        → faqat muallif, 48 soat, faqat matn
DELETE /api/chat/messages/:id
POST /api/chat/conversations/:id/messages/delete  { ids }  → OMMAVIY (≤ 100)
```

**OMMAVIY O'CHIRISH** (2026-12-10) — ilovadagi "belgilash rejimi":
`POST /api/chat/conversations/:id/messages/delete` → `{ "ids": ["<messageId>", …] }`.

```json
{ "success": true,
  "data": { "conversationId": "…", "deleted": ["id1", "id2"],
            "failed": [{ "id": "id3", "code": "DELETE_WINDOW_EXPIRED" }] } }
```

- **POST, `DELETE` EMAS**: tanali `DELETE` ni ba'zi proxy va klientlar tashlab yuboradi.
- **Bitta so'rov — bitta suhbat**: `ids` ichidagi boshqa suhbatning xabari `NOT_FOUND` bo'ladi (borligini oshkor qilmaydi). `ids`: bo'sh bo'lmasin, **≤ 100**, har biri 24-hex; takrorlari olib tashlanadi, aks holda 400.
- **Huquq bittalik yo'l bilan AYNI** (bitta funksiya — `canDeleteMessage`): moderator (`chat.moderate`) va guruh admin/owner'i — istalganini; qolgan hamma — faqat o'z xabarini va muddat ichida (xodim **48 soat**, o'quvchi **10 daqiqa**).
- **QISMAN BAJARILADI**: ruxsat berilgani o'chadi, qolgani `failed` da sababi bilan qaytadi — bitta xabarning muddati o'tgani butun tanlovni rad etmaydi.
- **IDEMPOTENT**: allaqachon o'chirilgan xabar xato emas, `deleted` ga qo'shiladi (so'rov qayta yuborilsa 403 chiqmaydi).
- **Bitta ham o'chmasa**: hammasi topilmagan bo'lsa **404**, aks holda **403**; ikkalasida ham `details.failed` ichida o'sha ro'yxat turadi. Kodlar barqaror: ilova matnni o'zi chiqaradi.
- **Alohida, qattiqroq chegara**: daqiqada 20 so'rov (bitta so'rov 100 xabarga tegadi).
- Real vaqt: xonaga **BITTA** `chat:messages_deleted` `{ conversationId, ids, deletedBy }` (+ eski ilovalar uchun bitta `conversation:updated`). `message:updated` har xabarga YUBORILMAYDI.
- O'chirilganlar ichida oxirgi xabar bo'lsa, suhbat kartasidagi matn (`lastPreview`) qolgan eng yangi xabardan qayta hisoblanadi; `lastMessageAt` TEGILMAYDI (ro'yxat tartibi o'zgarmasin).
- `DELETE /api/chat/messages/:id` o'zgarmadi.

Yuborish:
```json
// so'rov
{ "clientId": "f2c1…-uuid-v4", "type": "text", "text": "Salom",
  "uploadId": null, "replyToId": null, "storyId": null }

// javob: 201 (yangi) yoki 200 (allaqachon yozilgan — `created: false`)
{ "success": true, "created": true, "data": {
  "id": "6730…", "conversationId": "6731…", "seq": 419,
  "clientId": "f2c1…", "type": "text", "text": "Salom",
  "media": null, "replyToId": null, "storyId": null, "forwardedFromId": null,
  "flagged": false, "sender": { /* kartochka */ },
  "createdAt": "2026-11-26T09:12:04.000Z", "editedAt": null, "deletedAt": null
} }
```

⚠️ **`clientId` MAJBURIY va u idempotentlik kaliti** (UUID v4, ilova
yaratadi). Tarmoq uzilib qayta yuborilsa, server **ikkinchi xabar
yozmaydi** — o'sha xabarni `created: false` bilan qaytaradi. Shu sababli
outbox navbatida `clientId` **saqlanadi va o'zgartirilmaydi**.

⚠️ **`seq` — suhbatdagi o'rin.** Ilova xabarlarni `seq` bo'yicha tartiblaydi.
Bo'shliq ko'rsa (…5, 7) `GET …/messages?afterSeq=5` bilan to'ldiradi.
Tahrirlash va o'chirish `seq` ni **o'zgartirmaydi**.

⚠️ `type`: `text` | `image` | `video` | `voice` | `file` | `story_reply` |
`system`. Media turlarida `uploadId` majburiy. `system` — server yozadi
("Ali guruhga qo'shildi"), ilova uni markazda kulrang matn qilib chizadi.

⚠️ **O'chirilgan xabarda `text` va `media` — `null`**, `deletedAt` to'ldirilgan.
Ilova "Xabar o'chirildi" deb chizadi. (Moderator javobida matn ko'rinadi.)

⚠️ O'chirish muddati: o'quvchi **10 daqiqa**, xodim **48 soat**, guruh
admini va moderator — har doim.

⚠️ `flagged: true` — so'kinish filtri belgisi. **Bloklamaydi**: xabar
yoziladi; belgi faqat sinf rahbari/moderator ekranida ma'noga ega.

### 4.4 "O'qildi" belgisi

`POST /api/chat/conversations/:id/read { seq }` → `{ lastReadSeq }`.
Server `GREATEST` bilan yozadi, ya'ni **orqaga ketmaydi**.

Belgilar: soat (navbatda) → ✓ (serverda, `seq` bor) → ✓✓ (suhbatdosh
o'qidi: `conversation:read` hodisasidagi `seq ≥ xabar.seq`).
Guruhda ✓✓ — kamida bitta a'zo o'qisa; «Kim o'qidi» —
`GET /api/chat/messages/:id/readers`.

⚠️ Xabar ekranda **ko'ringanda** (`visibility_detector`) eng katta ko'ringan
`seq` 1 sekund debounce bilan yuboriladi. Ilova **fonda bo'lsa yuborilmaydi**.

### 4.5 `GET /api/chat/sync?since=<ISO>` — qayta ulanishda MAJBURIY

```json
{ "success": true, "data": {
  "now": "2026-11-26T09:15:00.000Z",
  "conversations": [
    { "conversation": { /* §4.1 obyekti */ },
      "messages": [ /* yangi, tahrirlangan va o'chirilgan xabarlar, seq asc */ ] }
  ] } }
```
⚠️ `since` berilmasa — hamma suhbat va oxirgi 200 xabar (sovuq start).
Keyingi chaqiruv uchun `data.now` ni saqlang (server soatidan, telefon
soatidan EMAS — telefonda vaqt noto'g'ri bo'lishi mumkin).

### 4.6 Sinf guruhlari

Har sinfga bitta `type: "class"` suhbat. A'zolar **avtomatik**:
o'quvchilar (`member`), dars beradigan o'qituvchilar + sinf rahbari + tyutor
(`admin`). O'rinbosar o'qituvchi qo'shilmaydi (u vaqtincha).

⚠️ O'quvchi **faqat o'z sinf guruhini** ko'radi va boshqa hech narsani:
istoriya yo'q, 1:1 yo'q, xodim qidiruvi yo'q.
⚠️ O'quvchi yuboradi: matn, rasm, ovozli xabar. Video/fayl — yo'q.
Tahrirlash — yo'q. O'chirish — 10 daqiqa. Yo'naltirish — yo'q.
⚠️ Ota-ona ilovasi (seans kanali `parent`) bu bo'limni **umuman ko'rmaydi**:
API 403 qaytaradi va push ham bormaydi (`parent` seanslari aniq
so'ralmaganda push'dan chiqarib tashlanadi — mavjud qoida).
⚠️ Sinf bitirsa `closedAt` qo'yiladi: tarix o'qiladi, kiritish paneli
o'rnida «Bu suhbat yopilgan» chiqadi.
⚠️ `onlyStaffPost: true` → kiritish paneli o'rnida «Bu guruhda faqat
ustozlar yozadi». `postBannedUntil` → «Siz 18:00 gacha yoza olmaysiz».

Admin uchun: `POST /api/chat/class-groups/resync` (ruxsat
`chat.classGroupsManage`) — joriy filialning hamma sinf guruhini qayta
sinxronlaydi.

---

## 5. Socket.IO

```dart
io(url, OptionBuilder()
    .setTransports(['websocket'])          // ⚠️ faqat websocket
    .setAuth({'token': accessToken})
    .build());
```

⚠️ **Bitta socket butun ilova uchun** (`SocialScope` ichida), ekranlar o'z
ulanishini ochmaydi. Ilova oldinga chiqqanda ulanadi, fonda 30 sekunddan
keyin uziladi (batareya), qaytganda **avval `GET /chat/sync`, keyin** qayta
ulanadi. Eksponensial kutish: 1–2–4…30 s.

Handshake xatolari (`connect_error` dagi `message`): `unauthorized`,
`session_ended`, `account_disabled`, `parent_channel_not_supported`,
`aggregate_token_not_supported` (umumiy ko'rinish tokeni — oddiy tokenga
o'tib qayta ulanish kerak), `too_many_connections`, `branch_not_found`.

### Ilova → server (hammasi `ack` bilan)

| Hodisa | Tana | `ack` |
|---|---|---|
| `message:send` | REST tanasi + `conversationId` | `{ ok, data: { message, created } }` |
| `conversation:read` | `{ conversationId, seq }` | `{ ok, data: { lastReadSeq } }` |
| `typing` | `{ conversationId, isTyping }` | `{ ok, data: { sent } }` |
| `messages:after` | `{ conversationId, afterSeq, limit }` | `{ ok, data: { items, pagination } }` |

`ack` xato shakli: `{ ok: false, error: { message, status, code, details } }`
— `code` REST bilan **aynan bir xil** (§1).

⚠️ `ack` **10 sekundda kelmasa** ilova REST yo'liga o'tadi: ikkalasi ham
bitta funksiyani chaqiradi, ya'ni natija bir xil (`clientId` takrorni
to'sadi).

### Server → ilova

| Hodisa | Ma'lumot |
|---|---|
| `message:new` | `{ conversationId, message }` |
| `message:updated` | `{ conversationId, message }` — tahrir yoki o'chirish |
| `conversation:read` | `{ conversationId, userId, seq }` |
| `conversation:updated` | `{ conversationId }` — nom, a'zolar, sozlama o'zgardi → suhbatni qayta o'qing |
| `typing` | `{ conversationId, userId, isTyping, ttlSec: 5 }` |
| `presence` | `{ userId, online, lastSeenAt }` — faqat 1:1 sheriklarga |
| `story:new` | `{ story, author }` |
| `story:deleted` | `{ storyId }` |
| `story:viewed` / `story:liked` / `story:unliked` | `{ storyId, viewerId|userId }` — muallifga |
| `story:commented` | `{ storyId, comment }` — muallifga |
| `story:stats` | `{ storyId, likesCount, commentsCount }` — istoriyani ko'rib turgan HAMMA XODIMGA (pastga qarang) |

⚠️ `typing` **saqlanmaydi**: `ttlSec` — "shu vaqtdan keyin o'zi o'chir"
degan maslahat, server taymer yuritmaydi.

⚠️ `conversation:updated` **ma'lumot olib kelmaydi**, faqat signal: ilova
`GET /chat/conversations` yoki `/sync` bilan yangilaydi.

### `story:stats` — layk va izoh soni jonli (2026-12-10)

```json
{ "storyId": "…", "likesCount": 12, "commentsCount": 3 }
```

Layk qo'yilganda, olinganda, izoh yozilganda va o'chirilganda yuboriladi.
Sonlar MUTLAQ qiymat (delta emas) — kelgan sonni shunchaki o'rniga qo'ying.

- ⚠️ **Istoriya ochiq turganda `GET /social/stories/:id` ni SO'RAB TURISH
  KERAK EMAS** — hodisa shu uchun qo'shildi.
- ⚠️ **Qamrov — XODIMLAR**, `story:new` dan farqli: o'quvchi va ota-onaga
  hech qanday son ko'rsatilmaydi (§3 `visibleCounts`), ya'ni ularga raqam
  yuborish ekranda hech narsani o'zgartirmasdi.
- ⚠️ **Lentadan chiqqan** (24 soati o'tgan) istoriyada sonlar faqat
  muallifga ko'rinadi — hodisa ham faqat unga ketadi.
- ⚠️ **KO'RISHLAR SONI BU HODISADA YO'Q**: u faqat muallif va
  moderatorga ko'rinadi, muallif esa uni avvalgidek `story:viewed` dan
  oladi.
- Muallifga atalgan `story:liked` / `story:unliked` / `story:commented`
  O'ZGARMADI (ularda "kim bosdi" bor) — `story:stats` ularga qo'shimcha.

---

## 6. Push (FCM)

`data` kalitlari — shartnoma. Push tokenini har logindan keyin
`POST /api/push/devices { token, platform }` bilan yuboring.

| Hodisa | Kimga | `data` | Eslatma |
|---|---|---|---|
| Yangi xabar | ovozsiz qilmagan, **socket'da onlayn bo'lmagan** a'zolar | `{ type: "chat", event: "message", conversationId, messageId, seq }` | Android `tag` = `conversationId`, iOS `thread-id` = `conversationId` |
| Boshqa qurilmada o'qildi | o'sha odamning boshqa telefonlari | `{ type: "chat", event: "read", conversationId, seq }` + **silent** | telefondagi bildirishnoma o'zi yo'qoladi |
| ~~Istoriyaga izoh~~ | — | `{ type: "story", event: "comment", storyId }` | **O'CHIRILGAN** (2026-12-10, pastga qarang) |
| ~~Istoriyaga layk~~ | — | `{ type: "story", event: "like", storyId }` | **O'CHIRILGAN** (2026-12-10, pastga qarang) |
| Istoriya o'chirildi (moderator) | muallif | `{ type: "story", event: "removed", storyId }` | |
| Profil rasmi olib tashlandi | egasi | `{ type: "story", event: "avatar_removed" }` | |
| Shikoyat | moderatorlar | `{ type: "report", event: "new", targetType, targetId }` | |

⚠️ **Yangi istoriya uchun push YO'Q** (ongli qaror: 60 xodim × 3 = kuniga
180 bildirishnoma bo'lardi). Lentadagi halqa `story:new` socket hodisasi
bilan yonadi.

⚠️ **ISTORIYAGA LAYK VA IZOH UCHUN HAM PUSH YUBORILMAYDI** (biznes
qarori, 2026-12-10). Sabab: ilova OCHIQ turganda bu bildirishnomalarni
o'zi yashirardi, lekin ilova YOPIQ bo'lsa notification blokini telefon
ko'rsatadi va ilova uni to'xtata olmaydi. Muallif yangi layk va izohni
`story:stats` (va `story:liked` / `story:commented`) hodisasidan biladi.

- Kerak bo'lsa qayta ochiladi: `STORY_PUSH_ENABLED`
  (`helpers/socialPush.helpers.js`) — bitta satr.
- O'sha paytda xabarlar **`channelId: "social"`** bilan ketadi, ya'ni
  foydalanuvchi telefon sozlamasidan FAQAT istoriya bildirishnomasini
  o'chira oladi; topshiriqlar o'z kanalida qoladi. Ilovada shu nomli
  kanal yaratilishi kerak.
- ⚠️ Moderator amallari (`event: "removed"`, `avatar_removed`) **o'z
  joyida qoldi** va hali `channelId` SIZ ketadi — ular kamdan-kam va
  muhim. Kerak bo'lsa ularni ham `social` kanaliga ko'chiramiz, ayting.

⚠️ **Ochiq suhbatga push kelsa bildirishnoma KO'RSATILMAYDI** — xabar
allaqachon ekranda.

⚠️ **Tungi sukunat**: 22:00–07:00 (Toshkent) oralig'ida **o'quvchi**
xabari uchun push `silent` bo'lib ketadi — xabar yo'qolmaydi, faqat
jiringlamaydi. Xodim xabarlari odatdagidek.

⚠️ `data.type = "ping"` — ovozsiz tekshiruv, ilova uni **jimgina
e'tiborsiz qoldiradi** (mavjud qoida, `docs/parental-control-api.md` §6).

---

## 7. Profil rasmi (avatar)

```
PUT    /api/profile/avatar          multipart, maydon nomi: image   (≤ 5 MB, jpeg/png/webp)
PUT    /api/profile/avatar/preset   { "preset": "math-03" }         (16 guruh × 01…10, §10.8)
DELETE /api/profile/avatar
DELETE /api/social/users/:userId/avatar    — moderator (stories.moderate)
```
Javob: `{ "success": true, "data": { "avatar": { url, preset, initials, color } } }`

⚠️ Server rasmni **kvadrat 512 px WebP** ga aylantiradi va EXIF/GPS ni
olib tashlaydi. Rasm va tayyor avatar **bir-birini almashtiradi**: rasm
yuklansa `preset` tozalanadi va aksincha.
⚠️ Tayyor avatarlar **serverda rasm sifatida yotmaydi** — faqat kod
saqlanadi, rasm `mbsi_social` paketi ichida (tarmoqsiz ham chiziladi).
⚠️ Chegara: soatda 10 marta almashtirish.
⚠️ Yuklash **optimistik** bo'lishi kerak: yangi rasm darhol ko'rinadi,
xato bo'lsa eskisiga qaytadi.

---

## 8. Mobil tomon uchun qisqa ro'yxat (tayyorlik mezonlari)

- [ ] Hamma model `fromJson` da **null-xavfsiz** — server yangi maydon
      qo'shsa ilova sinmaydi (`viewsCount` yo'qligi NORMAL hol).
- [ ] Chat ekranlari **faqat lokal bazadan** (drift) chiziladi, tarmoq
      bazani yangilaydi (`watch()`).
- [ ] Outbox: `clientId` saqlanadi, 3 urinishdan keyin qizil «!».
- [ ] Qayta ulanishda **`GET /chat/sync`**, keyin socket.
- [ ] Media keshi kaliti — **`mediaId`**, URL emas.
- [ ] Logout va filial almashtirishda **lokal chat bazasi tozalanadi**
      (ota-ona multi-akkaunt holati).
- [ ] Kvota tekshirilmaguncha kamera ochilmaydi.
- [ ] Ko'rishlar paketi 2–3 sekundda bir, har kadrda emas.
- [ ] Istoriya viewer'ida bir vaqtda ko'pi bilan 3 ta
      `VideoPlayerController` (xotira oqishi yo'q).
- [ ] `features: { stories: false, staffChat: false }` bilan o'quvchi
      ilovasida faqat sinf guruhi ko'rinadi.

---

## 9. Server tomonidagi qaror joylari (nosozlik izlashda kerak bo'ladi)

| Nima | Fayl |
|---|---|
| Kim nima qila oladi (xodim/o'quvchi/ota-ona) | `services/socialAccess.service.js` |
| Chatdagi to'siqlar (a'zolik, e'lon rejimi, sekin rejim) | `services/chatAccess.service.js` |
| Istoriya qoidalari, kunlik limit | `services/story.service.js` |
| Xabar, `seq`, idempotentlik, sinxron | `services/chat.service.js` |
| Sinf guruhi a'zoligi | `services/classChat.service.js` |
| Media yuklash va qayta ishlash | `services/mediaUpload.service.js` |
| Avatar | `services/avatar.service.js` |
| Socket va handshake | `realtime/socket.js`, `realtime/chat.handlers.js` |
| Push matni va `data` | `helpers/socialPush.helpers.js` |
| Chegaralar (MIME, hajm, davomiylik) | `helpers/socialMedia.helpers.js` |


---

## 10. 2026-11-27 QARORLARI — o'zgarishlar (server 2026-12-02)

> Bu bo'lim yuqoridagi qismlarning USTIDAN yoziladi: farq bo'lsa shu bo'lim to'g'ri.

### 10.1 Istoriya: auditoriya, matnli istoriya, o'quvchi va ota-ona

`POST /api/social/stories` (faqat xodim):

```jsonc
// rasm/video
{ "uploadId": "…", "caption": "…", "audience": "everyone" }   // audience: everyone (sukut) | staff
// matnli — yuklash bosqichi YO'Q
{ "text": "Bugun ochiq dars!", "background": "bg07", "audience": "staff" }
```

- `background` — `bg01`…`bg12`, noma'lum kod → 400. Matn ≤ 300. Matnli istoriya ham kunlik 3 taga kiradi.
- Istoriya obyektida yangi maydonlar: `type` (`media`|`text`), `audience`, `text`, `background`, `media` (matnlida `null`); xodimga matnli istoriyada `flagged` (so'kinish belgisi).
- **Sonlar (`likesCount`, `commentsCount`)**: aktiv istoriyada (24 soat) — hamma xodimga; profildagisida — faqat muallifga. `viewsCount` — faqat muallifga. **O'quvchi va ota-onaga hech qanday son kelmaydi** (maydon javobda yo'q).
- O'quvchi va ota-ona ochiq yo'llari: `GET /stories/feed`, `GET /stories/:id`, `POST /stories/views`, `POST|DELETE /stories/:id/like`, `GET /users/:userId/stories`, `POST /reports`. Qolgani — 403.
  - Ular faqat `audience = everyone` va muallif O'Z filialida ishlaydigan istoriyalarni ko'radi; boshqasini id bilan so'rasa — **404**.
  - Lentada o'quvchiga `isMyTeacher: true` guruhlari birinchi keladi («Mening ustozlarim»).
- Ota-ona va bola bitta `userId` — ko'rish/layk **seans kanali** bo'yicha alohida yoziladi (ota-ona ko'rgani bolaning ko'rishini yutmaydi).
- `GET /stories/:id/viewers|likes?kind=staff|student|parent` — statistika filtri. Har qatorda: `user`, `kind`, `kindLabel` («o'quvchi, 7-A» / «Ali Valiyevning ota-onasi»), `className`. Kursor endi `"<userId>:<kind>"` (javobdagi `nextCursor` ni o'zgartirmasdan qaytaring).

### 10.2 Izohlar — faqat xodim

- O'qish va yozish: aktiv istoriyada hamma xodim; profildagisida faqat muallif (o'qishda moderator ham).
- `PATCH /api/social/stories/:id/comments/:commentId { text }` — **faqat izoh muallifi** (1–500), javobda `editedAt` (ilovada «tahrirlangan»).
- `DELETE …/comments/:commentId` → **204**, faqat izoh muallifi. Istoriya muallifi va moderator ham o'chira OLMAYDI (403).

### 10.3 Media yuklash — o'zgarishlar

- O'quvchi `POST /social/uploads` ga kiradi, lekin faqat `purpose: chat` + `kind: voice|image`; qolgani 403. Ota-ona kanali — hamma media yo'lida 403.
- Yangi `kind: video_note` (dumaloq video xabar): `video/mp4`, **kvadrat** (`width = height`, aks holda 400), ≤ 8 MB, ≤ 60 s, faqat chat va faqat xodim. Kadr-rasm `thumbPutUrl` ga (video kabi).
- Yangi `purpose`: `feed` (lenta videosi, ≤ 500 MB, ≤ 10 daqiqa, `video/mp4` yoki `video/quicktime`) va `tuition_receipt` (chek rasmi, faqat `image`).
- Ixtiyoriy `fileName` — chatdagi hujjat nomi; media obyektida `fileName` qaytadi.
- ⚠️ Lenta videosi uchun server davomiylikni **fayldan** o'qiydi (`complete` bosqichida), mijozning soniga ishonmaydi. Server **kadr chiqarmaydi** (ffmpeg yo'q) — video kadr-rasmini ilova `thumbPutUrl` ga yuklaydi.

### 10.4 Chat

- Yangi xabar turi `video_note` (`uploadId` bilan). Ro'yxatdagi matn: «📹 Video xabar».
- **Chatni o'chirish**: `DELETE /api/chat/conversations/:id` — faqat `direct`, faqat o'zimdan. Javob `{ conversationId, deleted: true, clearedSeq }`. Ilova suhbat va xabarlarni lokal bazadan o'chiradi; yangi xabar kelsa chat bo'sh tarix bilan qaytadi (`conversation:updated` keladi).
- **Bo'sh shaxsiy chat** (hech kim yozmagan) ro'yxatda ham, `sync` da ham **yo'q**. Chat ochilganda suhbatdoshga `conversation:updated` YUBORILMAYDI — u suhbatni birinchi xabar bilan oladi.
- Suhbat obyektida `hidden` maydoni (`true` — ro'yxatda ko'rsatilmaydi; asosan `POST /chat/direct` javobida).
- **Tungi taqiq**: o'quvchi 22:00–07:00 sinf guruhiga yoza olmaydi (403 `NIGHT_QUIET`, `details.until`). O'qish mumkin. Kiritish paneli o'rnida: «Soat 07:00 dan keyin yoza olasiz».
- Yangi suhbat turlari: `staff` («MBSI School xodimlari» — 2026-12-09 dan, ilgari «Barcha xodimlar») va `leaders` («Rahbarlar»). Ikkalasi avtomatik, qo'lda a'zo qo'shib/chiqarib bo'lmaydi, chiqib bo'lmaydi (faqat ovozsiz). Ilovada ro'yxat tepasida pinlab ko'rsatiladi (`type` bo'yicha). O'quvchiga ko'rinmaydi.
  - E'lon rejimi (`onlyStaffPost: true`) bu guruhlarda — **faqat adminlar** yozadi (ta'sischi va `chat.moderate` egalari).
  - `GET /chat/conversations/:id/members?q=&cursor=&limit=` — bu guruhlarda qidiruv va kursor (`pagination.nextCursor`).
  - ⚠️ **NOM SERVERDAN KELADI** (`conversation.title`) — ilova guruh nomini o'zi yozmasin: push sarlavhasi ham o'sha maydondan olinadi, ya'ni nom o'zgarsa ikkisi ajralib ketardi. Nomni server kechki pass (03:45) va `npm run chat:bootstrap-staff-group` bilan o'zi to'g'rilaydi; o'zgarganda a'zolarga `conversation:updated` keladi.

### 10.5 Ta'lim videolari lentasi — `/api/feed`

Auditoriya TOKENDAN: xodim — `staff`, o'quvchi va ota-ona — `students`. Huquq rol/ruxsatdan emas, `FeedEditor` dan (boshqaruvchi — skript bilan).

| Yo'l | Kim | Javob / qoida |
|---|---|---|
| `GET /feed/me` | hamma | `{ isOwner, canPost, canDelete }` (o'quvchida hammasi `false`) |
| `GET /feed?categoryId=&cursor=&limit=&audience=` | hamma | `data: [post]`, `pagination.nextCursor`; `audience=students` faqat boshqaruvchi/muharrirga |
| `GET /feed/categories?audience=&all=true` | hamma | `[{ id, name, order, isActive, videosCount }]` — `videosCount = 0` ni ko'rsatmang |
| `POST /feed` | `canPost` | YouTube: `{ url, audience: "staff"|"students", categoryId, title? }`; o'z fayli: `{ source: "upload", mediaId, coverMediaId?, title, audience, categoryId }`. Takror video — 409 |
| `DELETE /feed/:id` | o'z posti yoki `canDelete` | 204 |
| `GET/POST /feed/editors`, `PATCH/DELETE /feed/editors/:userId` | boshqaruvchi | `{ canPost, canDelete }` |
| `POST /feed/categories`, `PATCH /feed/categories/:id`, `POST /feed/categories/reorder { ids }`, `DELETE /feed/categories/:id` | boshqaruvchi | ichida post bor kategoriya o'chirilmaydi — `{ hidden: true }` |

Post: `{ id, source, audience, category, title, url, videoId, thumbnailUrl, media, durationMs, createdAt }`. YouTube'da `media = null`, pleyer `videoId` bilan; o'z faylida `media.url` (imzolangan, kesh kaliti `media.id`).

O'z video fayli oqimi: `POST /social/uploads { purpose: "feed", kind: "video", mime, size, durationMs }` → PUT (+ kadr `thumbPutUrl`) → `complete` (server davomiylikni tekshiradi, 10:00 dan uzun — 400 `FEED_VIDEO_TOO_LONG`) → `POST /feed { source: "upload", mediaId }`.

### 10.6 Shaxsiy eslatmalar — `/api/notes` (xodim)

`GET /notes?page&limit(≤200)&search` · `POST /notes { clientId?, title?, text }` (201; shu `clientId` bor bo'lsa 200 + mavjudi) · `GET|PATCH|DELETE /notes/:id` · `POST /notes/import { notes: [{ clientId, title, text, createdAt }] }` (≤ 500) → `{ imported, skipped, total }`. Begona eslatma — 404. Chegaralar: sarlavha 200, matn 20 000, bir odamga 2 000.

### 10.7 To'lov kuzatuvi — `/api/tuition` (tyutor, filial rahbari, ta'sischi)

⚠️ Bu MOLIYA EMAS: hech qanday yo'l o'quvchi hisobiga pul yozmaydi.

| Yo'l | Kim | Vazifa |
|---|---|---|
| `GET /tuition/me` | xodim | `{ isTutor, isLeader, isOwner, tutorClassIds }` — ilova oynalarni shunga qarab ochadi |
| `GET /tuition/home` | tyutor | bugun (Toshkent) to'lov va'da qilganlar: `{ date, dateLabel, items }` |
| `GET /tuition/classes` | tyutor — o'z sinflari; rahbar/ta'sischi — filialdagi hammasi | `[{ id, name }]` |
| `GET /tuition/classes/:classId/students` | o'z sinfi / filial | `{ class, items: [row] }` — eng so'nggi o'zgarish tepada |
| `POST /tuition/calls` | tyutor | `{ clientId, studentId, outcome?: "reached"|"not_reached", plannedDate?: "YYYY-MM-DD", note? }` — kamida bittasi; sana bugun yoki keyin; idempotent (`clientId`) |
| `PUT /tuition/students/:studentId/state` | `paid` — tyutor/rahbar/ta'sischi; `left` — faqat tyutor; `unpaid` — tyutor/rahbar/ta'sischi | `{ state: "paid", receiptUploadId }`, `{ state: "left" }` yoki `{ state: "unpaid", reason? }` |
| `DELETE /tuition/students/:studentId/promise` | tyutor (o'z sinfi) / rahbar / ta'sischi | va'da sanasini o'chiradi; `{ reason? }` |
| `PATCH /tuition/students/:studentId/note` | tyutor (o'z sinfi) / rahbar / ta'sischi | `{ note, reason? }` — bo'sh qator yoki `null` izohni O'CHIRADI |
| `GET /tuition/students/:studentId/calls` | o'z sinfi / filial | `{ items: [call], events: [event] }` — tahrirlash oynasi `callId` ni shundan oladi |
| `PATCH /tuition/calls/:callId` | yozuv muallifi (tyutor) / rahbar / ta'sischi | `{ outcome?, plannedDate?, note?, reason? }` — faqat yuborilgan maydon o'zgaradi |
| `DELETE /tuition/calls/:callId` | yozuv muallifi (tyutor) / rahbar / ta'sischi | yozuvni o'chiradi (yumshoq); `{ reason? }` |
| `GET /tuition/students/:studentId/receipts` | rahbar/ta'sischi — hammasi; tyutor — o'zi yuklagani | `[{ id, media: { url… }, uploadedBy, createdAt }]` (havola vaqtinchalik) |
| `DELETE /tuition/receipts/:receiptId` | tyutor — faqat O'ZI yuklaganini; rahbar/ta'sischi — istalganini | `{ reason? }` → `{ deleted, receiptsLeft, shouldReviewState, status }` |
| `GET /tuition/reports/daily?date=YYYY-MM-DD&branchId=` | ta'sischi (barcha / bitta filial), rahbar (o'z filiali) | `{ totals, byTutor, paid, payingToday, left }` |

`row`: `{ student: { id, fullName }, class, parent: { name, phone }, payment: { month, amount, paidAmount, debt } | null, status: { state, plannedDate, plannedDateLabel, paidAt, lastOutcome, lastNote, lastCallAt, updatedBy, updatedAt, version }, receipt }`. `parent.name` hozircha `null` (o'quvchi kartasida ota-ona ismi saqlanmaydi).

Chek: `POST /social/uploads { purpose: "tuition_receipt", kind: "image", … }` → PUT → `complete` → `PUT …/state { state: "paid", receiptUploadId }`.

`call`: `{ id, clientId, studentId, classId, tutorId, tutor, outcome, plannedDate, plannedDateLabel, note, createdAt, createdAtLabel, editedAt, deletedAt, canEdit }`.
`event` (tuzatishlar jurnali): `{ id, action, summary, reason, actor, createdAt, createdAtLabel }`; `action` — `state.revert` | `promise.clear` | `note.update` | `note.clear` | `receipt.delete` | `call.update` | `call.delete`.

**XATO BELGINI TUZATISH** (2026-12-09). Javob shakli o'zgarmagan: `{ status, changed }`.

- **Belgini olib tashlash** — `PUT …/state { state: "unpaid", reason? }`: `paid` / `promised` / `left` → `unpaid`, `paidAt` / `leftAt` / `plannedDate` tozalanadi, `version` oshadi. `changed: false` — allaqachon toza (idempotent).
- ⚠️ `left` ni QO'YISH faqat tyutorda qoldi, QAYTARISH esa rahbar va ta'sischida ham bor: guruhi olib qo'yilgan tyutorning xato belgisini kimdir tuzatishi kerak.
- ⚠️ **CHEK BELGI BILAN BIRGA O'CHMAYDI** va aksincha: «rasm xato» bilan «to'lov bo'lmagan» — boshqa qaror. Oxirgi chek o'chirilganda holat AVTOMAT qaytmaydi, javobda `receiptsLeft: 0` va `shouldReviewState: true` keladi — ilova «Belgini olib tashlash» ni ochiq taklif qiladi.
- ⚠️ **ESKI QIYMAT TIKLANMAYDI**: qo'ng'iroq yozuvi tahrirlanganda/o'chirilganda holatdagi qiymat (va'da sanasi, izoh, natija) AYNAN shu yozuvdan kelgan bo'lsa ergashadi, boshqasidan kelgan bo'lsa tegilmaydi; oldingi yozuvdan qayta hisoblanmaydi.
- ⚠️ `PATCH /tuition/calls/:callId { plannedDate: null }` — va'dani bekor qilishning ikkinchi yo'li (`DELETE …/promise` bilan AYNI natija), agar kartadagi sana shu yozuvdan kelgan bo'lsa.
- ⚠️ O'chirilgan yozuv `clientId` ni EGALLAB turadi: ayni `clientId` bilan qayta yuborilgan `POST /calls` uni TIKLAMAYDI (javobda `deletedAt`) — yangi yozuv uchun yangi `clientId` kerak.
- Holat oraliqda boshqa odam tomonidan o'zgarsa — **409** («Holat oraliqda o'zgardi»): ro'yxatni qayta o'qing.
- Kunlik hisobot qaytarilgan belgini HISOBGA OLADI: «To'ladi» / «Chiqib ketdi» `paidAt` / `leftAt` dan o'qiladi (ular tozalanadi), bekor qilingan va'da `payingToday` dan chiqadi, o'chirilgan qo'ng'iroq esa sanoqqa kirmaydi.

Real vaqt: socket `tuition:status` — `{ studentId, classId, branchId, state, plannedDate, paidAt, leftAt, lastOutcome, lastNote, lastCallAt, receiptMediaId, receiptDeletedId, updatedBy, version }` (har tuzatishdan keyin ham yuboriladi). Telefon hodisada YO'Q. **`version` eski bo'lsa e'tiborsiz qoldiring**; qayta ulanganda ro'yxatni REST bilan qayta o'qing.

### 10.8 Profil rasmi — tayyor avatar kodlari

`PUT /api/profile/avatar/preset { preset }` faqat mbsi_school emoji katalogi kodini qabul qiladi: `<kalit>-NN`, NN = `01…10`, kalitlar — `teacher, math, physics, chemistry, biology, geography, history, literature, languages, informatics, art, music, sport, technology, animals, other` (16 × 10 = 160 kod). Boshqa kod — 400. Eski `a01…a24` endi qabul qilinmaydi. Server faqat KODNI saqlaydi — emoji va guruh rangi paketda. Yangi belgi faqat guruh oxiriga qo'shiladi (11-belgi kerak bo'lsa serverda bitta son oshiriladi).

### 10.9 Socket — yangi hodisalar

| Hodisa | Ma'lumot |
|---|---|
| `story:viewed`, `story:liked`, `story:unliked` | endi `viewerKind` / `userKind` ham (`staff`|`student`|`parent`) |
| `story:new`, `story:deleted` | `everyone` istoriyada muallif filiallaridagi o'quvchilarga ham |
| `tuition:status` | §10.7 |
| `chat:messages_deleted` | `{ conversationId, ids, deletedBy }` — ommaviy o'chirish (§4.3), xonaga BITTA |
