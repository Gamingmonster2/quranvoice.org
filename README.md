# quranvoice.org

ترحيل موقع Quran Voice من WordPress/WXR إلى موقع ثابت على Cloudflare Pages.

## المحتويات

- `scripts/extract-wxr.mjs` — استخراج WXR/XML إلى JSON.
- `scripts/download-images.mjs` — تنزيل مرفقات wp-content/uploads.
- `scripts/build.mjs` — توليد HTML ثابت، sitemap، redirects، وخريطة تحويلات Function.
- `scripts/enhance-articles.mjs` — تحسين أقدم 50 مقالة: عناوين وأوصاف، تضمينات يوتيوب/قرآن تي في متجاوبة، وشريط معلومات المقالة.
- `data/enhancements.json` — طبقة التحسين التي يقرأها `build.mjs` قبل توليد الصفحات.
- `scripts/deploy-network-shim.cjs` — إلغاء مهلة Headers الخاصة بـ Node أثناء رفع Cloudflare Pages عند الحاجة.
- `src/template.html` — قالب الصفحة.
- `assets/css/style.css` — نظام التصميم: palette Kadence، خطوط Tajawal/Amiri، صفوف عريضة، ومكوّنات مشتركة.
- `assets/` — CSS/JS.
- `functions/index.js` — تحويل روابط `?p=` و`?page_id=` القديمة على الجذر فقط، حتى لا تستهلك بقية الصفحات والصور حصة Workers اليومية.
- `dist/_routes.json` — يقيّد استدعاء Functions على `/` فقط؛ كل المسارات الأخرى ملفات ثابتة مجانية غير محدودة الطلبات.
- `data/` — البيانات المستخرجة.
- `dist/` — ناتج البناء الجاهز للنشر.

## التشغيل

```bash
npm install
node scripts/extract-wxr.mjs "C:\path\to\export.xml"
node scripts/download-images.mjs
node scripts/enhance-articles.mjs
node scripts/build.mjs
```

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
