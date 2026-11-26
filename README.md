# quranvoice.org

ترحيل موقع Quran Voice من WordPress/WXR إلى موقع ثابت على Cloudflare Pages.

## المحتويات

- `scripts/extract-wxr.mjs` — استخراج WXR/XML إلى JSON.
- `scripts/download-images.mjs` — تنزيل مرفقات wp-content/uploads.
- `scripts/build.mjs` — توليد HTML ثابت، sitemap، redirects، وخريطة تحويلات Function.
- `src/template.html` — قالب الصفحة.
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
node scripts/build.mjs
```

## النشر على Cloudflare Pages

```bash
npx wrangler pages deploy dist --project-name quranvoice-org
```

> لا تغيّر DNS أو النطاق الحقيقي قبل مراجعة النسخة التجريبية والموافقة الصريحة.
