# quranvoice.org

ترحيل موقع Quran Voice من WordPress/WXR إلى موقع ثابت على Cloudflare Pages.

## المحتويات

- `scripts/extract-wxr.mjs` — استخراج WXR/XML إلى JSON.
- `scripts/extract-comments.mjs` — استخراج التعليقات المعتمدة القديمة إلى `data/comments.json`.
- `scripts/download-images.mjs` — تنزيل مرفقات wp-content/uploads.
- `scripts/build.mjs` — توليد HTML ثابت، sitemap، redirects، وخريطة تحويلات Function.
- `scripts/enhance-articles.mjs` — تحسين أقدم 50 مقالة: عناوين وأوصاف، تضمينات يوتيوب/قرآن تي في متجاوبة، وشريط معلومات المقالة.
- `data/enhancements.json` — طبقة التحسين التي يقرأها `build.mjs` قبل توليد الصفحات.
- `data/comments.json` — التعليقات المعتمدة القديمة، تُعرض ثابتاً تحت المقالات دون بريد أو IP.
- `scripts/fetch-quran-gateway.mjs` — تحويل بيانات إضافة Quran Gateway المؤرشفة إلى `data/quran-gateway.json` دون تثبيت الإضافة المغلقة.
- `scripts/extract-asma.mjs` — استخراج أسماء الله الحسنى من كود الويدجت المضمن إلى `data/asma.json`.
- `scripts/optimize-images.py` — تنزيل صور المقالات الخارجية، وإنشاء نسخ WebP محسّنة محلياً، وكتابة `data/image-map.json`.
- `public/assets/img/logo.webp` — اللوجو الأصلي بعد نسخه من مرفقات WXR وربطه بالهيدر.
- `scripts/deploy-network-shim.cjs` — إلغاء مهلة Headers الخاصة بـ Node أثناء رفع Cloudflare Pages عند الحاجة.
- `src/template.html` — قالب الصفحة.
- `assets/css/style.css` — نظام التصميم: palette Kadence، خطوط Tajawal/Amiri، صفوف عريضة، ومكوّنات مشتركة.
- `assets/` — CSS/JS.
- `functions/index.js` — تحويل روابط `?p=` و`?page_id=` القديمة على الجذر فقط، حتى لا تستهلك بقية الصفحات والصور حصة Workers اليومية.
- `functions/api/contact.js` — إرسال الملاحظات والرسائل والتعليقات إلى بوت تيليجرام واحد عبر `/api/contact`.
- `dist/_routes.json` — يقيّد استدعاء Functions على `/` و`/api/*` فقط؛ كل المسارات الأخرى ملفات ثابتة مجانية غير محدودة الطلبات.
- `data/` — البيانات المستخرجة.
- `dist/` — ناتج البناء الجاهز للنشر.

## التشغيل

```bash
npm install
node scripts/extract-wxr.mjs "C:\path\to\export.xml"
node scripts/extract-comments.mjs "C:\path\to\export.xml"
node scripts/download-images.mjs
node scripts/enhance-articles.mjs
node scripts/fetch-quran-gateway.mjs
node scripts/extract-asma.mjs
python scripts/optimize-images.py   # يتطلب Pillow
node scripts/build.mjs
```

> لا تُثبَّت إضافة Quran Gateway: أُغلقت في 2025-12-16 بسبب ثغرة أمنية. يُعاد إنتاج مخرجاتها الثابتة فقط من مصدرها المؤرشف، مع تسجيل المصدر/الترخيص في `data/quran-gateway.json` وفي تذييل الصفحات.

 الآيات تُعرض داخل HTML مباشرة عبر `get_sorah[n[,lang]]` و`get_all_sorah[lang]`، والصفحات الناتجة تحت `/quran/{lang}/{n}/` ثابتة بالكامل ولا تستدعي Functions. أسماء الله الحسنى تُعرض كقائمة HTML من `data/asma.json` بدل سكربت iframe القديم.

## النشر على Cloudflare Pages

```bash
npx wrangler pages deploy dist --project-name quranvoice-org
```

إذا فشل الرفع بـ `UND_ERR_HEADERS_TIMEOUT` (دفعات base64 كبيرة على اتصال بطيء)، حمّل `scripts/deploy-network-shim.cjs` قبل Wrangler لإلغاء مهلة 300 ثانية في Node:

```powershell
$env:NODE_OPTIONS = '--require C:\quranvoice\repo\scripts\deploy-network-shim.cjs'
npx wrangler pages deploy dist --project-name quranvoice-org --branch main
```

> لا تغيّر DNS أو النطاق الحقيقي قبل مراجعة النسخة التجريبية والموافقة الصريحة.

## إعداد بوت تيليجرام الموحّد

البوت واحد لكل المواقع؛ يختلف لكل موقع اسمه ووجهة الاستلام فقط. أضف الأسرار في Cloudflare Pages (لا تكتب التوكن في الملفات أو المحادثة):

```powershell
npx wrangler pages secret put TELEGRAM_BOT_TOKEN --project-name quranvoice-org
npx wrangler pages secret put TELEGRAM_CHAT_ID --project-name quranvoice-org
npx wrangler pages secret put TELEGRAM_THREAD_ID --project-name quranvoice-org
```

- `TELEGRAM_CHAT_ID`: رقم المحادثة أو السوبرغروب، أو عدة معرّفات مفصولة بفواصل.
- `TELEGRAM_THREAD_ID`: اختياري، لإرسال كل موقع إلى Topic داخل سوبرغروب واحد.
- `SITE_NAME`: ليست سراً؛ يُضبط في `wrangler.toml` تحت `[vars]` كـ `SITE_NAME = "Quran Voice"`. إذا كانت اللوحة تسمح فقط بالأسرار لأن `wrangler.toml` يدير المتغيرات، يمكن أيضاً إضافتها بـ `npx wrangler pages secret put SITE_NAME --project-name quranvoice-org`.

النماذج ثلاثة تشير جميعها إلى `/api/contact`: ملاحظة سريعة ورسالة خاصة في تذييل كل صفحة، وتعليق أسفل كل مقال. لا يوجد تسجيل، ولا تُخزَّن الرسائل الجديدة في الموقع؛ تصل إلى تيليجرام فقط ويُرَد عليها لاحقاً. التعليقات القديمة المعتمدة تُعرض ثابتاً من `data/comments.json` دون بريد أو IP.
