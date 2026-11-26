# دليل نقل quranvoice.org إلى Cloudflare Pages

خطة قابلة للتكرار مبنية على نقل quranvoice.org من WordPress/WXR إلى موقع ثابت.

## 1. التقنية المستخدمة

لم يتم الزحف صفحة بصفحة. المصدر كان تصدير WordPress WXR/XML (`quranvoice.WordPress.2026-11-26.xml`).

| الجزء | الملف | الوظيفة |
|---|---|---|
| الاستخراج | `scripts/extract-wxr.mjs` | قراءة WXR وتحويل المنشورات/الصفحات/التصنيفات/المرفقات إلى JSON |
| الصور | `scripts/download-images.mjs` | تنزيل مرفقات `wp-content/uploads` مرة واحدة إلى `public/` |
| التوليد | `scripts/build.mjs` | قالب HTML واحد + JSON ⇒ HTML ثابت لكل رابط + sitemap + redirects |
| القالب | `src/template.html` + `assets/css/style.css` | واجهة ثابتة خفيفة RTL |
| حماية الروابط | `functions/index.js` + `functions/_lib/redirect-map.js` + `dist/_redirects` | تحويل `?p=` و`?page_id=` على الجذر فقط، والمسارات القديمة عبر `_redirects` |
| النشر | Wrangler / Cloudflare Pages | نشر `dist/` على `*.pages.dev` قبل لمس DNS |

## 2. لقطة المصدر الحالية

- المنشورات المنشورة: 1083
- الصفحات المنشورة: 23
- المرفقات: 349
- الوسوم: 541
- تحويلات الاستعلام: 1106 (`?p=` و`?page_id=`)
- تحويلات المسار: 1035 (لتطبيع slugs)

## 3. ترتيب المصادر لمواقع أخرى

1. **تصدير رسمي / SQL dump** — الأفضل: يعطى IDs القديمة وسجل 404 والبيانات المخفية.
2. **REST API** — مناسب لـ WordPress عند غياب SQL: `/wp-json/wp/v2/...`
3. **sitemap.xml + RSS** — لاكتشاف الروابط المفهرسة بسرعة.
4. **Wayback CDX API** — لاسترجاع الروابط المؤرشفة المفقودة.
5. **زاحف HTML** — آخر حل فقط.

## 4. أخطاء متوقعة والدروس

| الخطأ | التصحيح | الدرس |
|---|---|---|
| Function تستقبل `url` مباشرة فتسبب 500 | استخدم `request` ثم `new URL(request.url)` | اختبر Function محلياً قبل النشر |
| استخدام `--compat-date` | الصحيح `--compatibility-date` | تحقق من أعلام Wrangler المثبتة |
| وضع خريطة الروابط داخل `functions/` | انقلها إلى `functions/_lib/` | المجلدات التي تبدأ بـ `_` لا تُعامل كمسارات |
| `_redirects` لا يطابق `?p=` | استخدم Pages Function للاستعلامات | افصل redirects الثابتة عن query strings |
| دالة `[[path]].js` شاملة تستهلك حصة Workers | قلّصها إلى `functions/index.js` للجذر فقط | طلبات Pages Functions تُحسب ضمن 100,000/يوم على مستوى الحساب كله، بينما الملفات الثابتة لا تُحسب |
| وجود `functions/` يجعل كل الطلبات تستدعي الدالة افتراضياً | أضف `dist/_routes.json` بـ `include: ["/"]` و `exclude: []` | تحقّق من `_routes.json` المولّد: `wrangler pages functions build functions --output-routes-path <file>`؛ يجب أن يكون `/` لا `/*` |
| فشل الرفع بـ `UND_ERR_HEADERS_TIMEOUT` عند ~2000 ملف | حمّل `scripts/deploy-network-shim.cjs` عبر `NODE_OPTIONS=--require ...` | Wrangler يرسل دفعات base64 ضخمة؛ مهلة Node الافتراضية 300 ثانية قد تنتهي على اتصال بطيء |
| الصفحة الرئيسية تتحول إلى `/home/` مع 301 من `/` | احتفظ بـ `/` للصفحة التي رابطها الأصلي `/`، وحوّل `/home/` إلى `/` | WXR يعطي_link الصفحة الرئيسية `/` رغم أن slug لها `home` |
| حلقة 301 من مسار `%`-مشفّر إلى نفس المسار العربي | احذف التحويل إذا كان `decodeURIComponent(from) === to` | Cloudflare يفكّ الترميز قبل مطابقة `_redirects`؛ تحويلات `%d9...` إلى العربية كانت لا نهائية |
| المحتوى يُحقن بـ JavaScript فقط | أدرج النص الكامل في HTML الناتج | SEO يحتاج المحتوى في HTML نفسه |
| slugs بإيموجي/ترميز مختلط | طبّع slug وأضف 301 من كل الصيغ القديمة | لا تترك slugs غير مستقرة |
| تصنيفات/معرّفات غير متطابقة بعد الدمج | تحقق من مرجعية كل ID قبل الدمج | لا تدمج بيانات بدون فحص مرجعي |

## 5. المراحل

### المرحلة 1 — الجرد
- اجمع WXR/SQL/sitemap/robots/سجل 404/Search Console.
- احصر المنشورات، الصفحات، المرفقات، `?p=`، والروابط المؤرشفة.
- لا DNS، لا نشر على النطاق الحقيقي، لا أسرار في الكود.

### المرحلة 2 — خريطة هوية الروابط
أنشئ جدولاً: `old_id → old_slug → old_path → new_path → status`.

### المرحلة 3 — حماية الروابط أولاً
- `_redirects` للمسارات الثابتة.
- Function على الجذر فقط لاستعلامات `?p=` و`?page_id=` لتجنّب استهلاك الحصة اليومية.
- اختبر بـ curl: `/`, `/?p=ID`, `/old-slug/`, صفحة 404.

### المرحلة 4 — تنظيف البيانات
- مخطط موحد: `id, slug, title, excerpt, content, categories, tags, date, modified, oldPath, path`.
- نظّف HTML الخطير/الفارغ بحذر، لا تكسر التضمينات المفيدة.
- تحقق من اللغة، العناوين، الأوصاف، والتصنيفات.

### المرحلة 5 — الصور
- نزّل مرة واحدة، مسار مستقر.
- حوّل إلى WebP عند الحاجة.
- تحقق من كل مرجع صورة في المحتوى.

### المرحلة 6 — التوليد الثابت
- HTML حقيقي لكل رابط، ليس shell فارغ.
- canonical ذاتي، OG/Twitter، JSON-LD، sitemap بـ lastmod.
- hreflang فقط عند وجود ترجمة فعلية مقابلة.

### المرحلة 7 — ضبط الجودة
أوقف البناء عند: slug مكرر، رابط داخلي مكسور، صورة مفقودة حرجة، عنوان/وصف فارغ، محتوى فارغ منشور.

### المرحلة 8 — نشر تجريبي
- انشر على `*.pages.dev` فقط.
- الأسرار في إعدادات Cloudflare، لا في Git.

### المرحلة 9 — القياس
- curl للتحويلات وسلاسل 301.
- Lighthouse/WebPageTest.
- راقب 404 في سجلات Cloudflare.

### المرحلة 10 — الإطلاق
1. مراجعة المستخدم على النسخة التجريبية.
2. موافقة صريحة قبل لمس DNS.
3. ربط النطاق/تغيير DNS.
4. إعادة اختبار التحويلات على النطاق الحقيقي.
5. إرسال sitemap إلى Google Search Console.
6. متابعة التغطية و404 لأسابيع.

## 6. أوامر سريعة

```bash
npm install
node scripts/extract-wxr.mjs "C:\quranvoice\quranvoice.WordPress.2026-11-26.xml"
node scripts/download-images.mjs
node scripts/build.mjs
npx wrangler pages deploy dist --project-name quranvoice-org
```
