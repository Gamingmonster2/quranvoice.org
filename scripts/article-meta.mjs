// Shared, deterministic article metadata for the static Quran Voice build.
// No network calls here: callers pass the cached TVQuran / YouTube / Wikipedia data.

export const SURAHS = [
  'الفاتحة', 'البقرة', 'آل عمران', 'النساء', 'المائدة', 'الأنعام', 'الأعراف', 'الأنفال', 'التوبة', 'يونس',
  'هود', 'يوسف', 'الرعد', 'إبراهيم', 'الحجر', 'النحل', 'الإسراء', 'الكهف', 'مريم', 'طه',
  'الأنبياء', 'الحج', 'المؤمنون', 'النور', 'الفرقان', 'الشعراء', 'النمل', 'القصص', 'العنكبوت', 'الروم',
  'لقمان', 'السجدة', 'الأحزاب', 'سبأ', 'فاطر', 'يس', 'الصافات', 'ص', 'الزمر', 'غافر',
  'فصلت', 'الشورى', 'الزخرف', 'الدخان', 'الجاثية', 'الأحقاف', 'محمد', 'الفتح', 'الحجرات', 'ق',
  'الذاريات', 'الطور', 'النجم', 'القمر', 'الرحمن', 'الواقعة', 'الحديد', 'المجادلة', 'الحشر', 'الممتحنة',
  'الصف', 'الجمعة', 'المنافقون', 'التغابن', 'الطلاق', 'التحريم', 'الملك', 'القلم', 'الحاقة', 'المعارج',
  'نوح', 'الجن', 'المزمل', 'المدثر', 'القيامة', 'الإنسان', 'المرسلات', 'النبأ', 'النازعات', 'عبس',
  'التكوير', 'الانفطار', 'المطففين', 'الانشقاق', 'البروج', 'الطارق', 'الأعلى', 'الغاشية', 'الفجر', 'البلد',
  'الشمس', 'الليل', 'الضحى', 'الشرح', 'التين', 'العلق', 'القدر', 'البينة', 'الزلزلة', 'العاديات',
  'القارعة', 'التكاثر', 'العصر', 'الهمزة', 'الفيل', 'قريش', 'الماعون', 'الكوثر', 'الكافرون', 'النصر',
  'المسد', 'الإخلاص', 'الفلق', 'الناس',
];

const SURAH_BY_COMPACT = new Map(SURAHS.map(name => [compact(name), name]));
const NOISE = /تلاوات|القرآن|القران|أذكار|اذكار|أذان|اذان|التكبير|رقية|تحميل|mp3|download|app|صوت|المصحف|ترجمة|تفسير|خطب|دعاء|أناشيد|اناشيد|مختارات|الموذن|رمضان|الحرم|مكة|المدينة|فيديو|يوتيوب|مباشر|مصحف/i;

export function analyzePost(post, { tvEntry = null, bios = {}, ytMeta = null } = {}) {
  const title = String(post?.title || '');
  const categories = (post?.categories || []).map(c => String(c.name || '')).join(' ');
  const content = String(post?.content || '');
  const text = [title, categories, tvEntry?.reciter, tvEntry?.title, ytMeta?.title, ytMeta?.author].filter(Boolean).join(' \n ');

  const reciter = detectReciter(text, bios) || cleanReciter(tvEntry?.reciter) || '';
  const bio = bioFor(reciter, bios);
  const surah = detectSurah(title) || detectSurah(content.slice(0, 1200));
  const hasVideo = !tvEntry && /(?:youtube\.com|youtu\.be)/i.test(content);
  const kind = tvEntry?.kind === 'collection' ? 'mushaf'
    : hasVideo ? 'video'
    : /أذكار|اذكار|أذان|اذان|تكبير|دعاء|رقية|أنشودة|انشودة|قصيدة|خطبة|محاضرة|درس|تفسير|حديث|قانون|فكر|كتاب|شرح|سلسلة|لقاء|حلقة|ندوة|برنامج|الموقع الرسمي/i.test(`${title} ${categories}`) ? 'other'
    : (!title.trim() && !String(content).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim() ? 'empty' : 'recitation');
  const videoTitle = ytMeta?.title || '';
  const videoAuthor = ytMeta?.author || '';
  const topic = cleanTopic(videoTitle || title, reciter);
  return {
    reciter: cleanReciter(reciter),
    bio,
    surah,
    kind,
    riwayah: String(tvEntry?.riwayah || '').trim(),
    videoTitle,
    videoAuthor,
    topic,
    tvEntry,
  };
}

export function detectReciter(text, bios = {}) {
  const hay = compact(text);
  if (!hay) return '';
  const aliases = Object.keys(bios)
    .map(alias => ({ alias, c: compact(alias) }))
    .filter(x => x.c.length >= 6)
    .sort((a, b) => b.c.length - a.c.length);
  for (const { alias, c } of aliases) {
    if (hay.includes(c)) return alias;
  }
  return '';
}

export function bioFor(name, bios = {}) {
  if (!name) return null;
  const direct = bios[name];
  if (direct?.extract) return direct;
  const c = compact(name);
  const key = Object.keys(bios).find(k => compact(k) === c || compact(k).includes(c) || c.includes(compact(k)));
  return key && bios[key]?.extract ? bios[key] : null;
}

export function detectSurah(text) {
  const raw = String(text || '');
  const names = [...SURAHS].sort((a, b) => b.length - a.length);
  for (const name of names) {
    const re = new RegExp(`(?:سورة|سور)\\s+${escapeRe(name)}(?![\\p{L}])`, 'u');
    if (re.test(raw)) return name;
  }
  return '';
}

export function makeArticleTitle(post, analysis) {
  const reciter = analysis.reciter;
  const original = String(post?.title || '').replace(/\s+/g, ' ').trim();
  const sh = reciter ? `الشيخ ${reciter}` : '';
  let title;

  if (analysis.kind === 'empty') {
    title = 'تلاوات منوعة من القرآن الكريم — استمع واختر ما تحب';
  } else if (analysis.kind === 'video') {
    title = cleanTitleText(analysis.videoTitle || original)
      || (analysis.surah ? `فيديو: تلاوة من سورة ${analysis.surah}` : 'فيديو قرآني مختار');
    if (reciter && !titleIncludes(title, reciter)) title = `${title} | ${sh}`;
  } else if (analysis.kind === 'mushaf' && reciter) {
    title = `الاستماع إلى المصحف كاملًا بصوت ${sh}${analysis.riwayah ? ` برواية ${analysis.riwayah}` : ''}`;
  } else if (analysis.kind === 'other') {
    const base = analysis.topic || cleanTopic(original, reciter);
    title = base
      ? (reciter && !titleIncludes(base, reciter) ? `${base} — ${sh}` : base)
      : original;
  } else if (reciter) {
    title = analysis.surah
      ? `استمع إلى تلاوة خاشعة من سورة ${analysis.surah} بصوت ${sh}`
      : `الاستماع إلى القرآن الكريم بصوت ${sh} — تلاوة خاشعة`;
  } else {
    title = cleanTitleText(original)
      || (analysis.surah ? `تلاوة من سورة ${analysis.surah}` : 'تلاوة قرآنية مختارة');
  }

  title = title.replace(/\s+/g, ' ').trim();
  if (title.length > 95) title = title.slice(0, 92).replace(/\s+\S*$/, '') + '…';
  return title;
}

export function makeArticleDescription(analysis, seed) {
  const intro = introText(analysis, seed);
  const sentence = intro.split(/(?<=[.!؟])\s+/).slice(0, 2).join(' ');
  return clamp(sentence, 158);
}

export function introText(analysis, seed) {
  const { reciter, surah, kind, riwayah, videoTitle, videoAuthor, topic } = analysis;
  const sh = reciter ? `الشيخ ${reciter}` : 'أحد القراء';
  const surahPart = surah ? `من سورة ${surah} ` : '';
  const topicPart = topic && topic !== videoTitle ? `«${topic}»` : '';
  let variants;

  if (kind === 'empty') {
    variants = [
      'هذه صفحة مدخل إلى التلاوات المنوعة على موقع قرآن فويس. تصفّح قسم القرآن للوصول إلى المصحف كاملًا وأصوات القراء المختارة، واستمع إلى ما تيسّر لك من كتاب الله.',
      'لا يوجد في هذه الصفحة تسجيل مباشر، لكن يمكنك الانتقال إلى قسم القرآن للاستماع إلى التلاوات واختيار القارئ والسورة التي تريد. نعمل باستمرار على إثراء الصفحات وتحديثها.',
    ];
  } else if (kind === 'video') {
    const subject = videoTitle || topic || 'هذا الفيديو';
    const from = videoAuthor ? ` من قناة ${videoAuthor}` : '';
    variants = [
      `شاهد ${subject}${from} داخل هذه الصفحة. يقدّم الفيديو مادة مرئية مختارة بعناية، ويمكنك تشغيله مباشرة أو تكبيره إلى ملء الشاشة لمتابعة أدق التفاصيل.`,
      `يقدّم هذا المقطع ${subject}${from}، ضمن اختيارات موقع قرآن فويس من المقاطع القرآنية والدينية. شغّل الفيديو من المشغّل أدناه، ويمكنك إيقافه والعودة إليه في أي وقت.`,
      `في هذا الفيديو تجد ${subject}${from}، مع إمكانية المشاهدة على الهاتف والحاسوب دون تنزيل أي تطبيق. خصّص دقائق للاستماع والمشاهدة بتأمل، ثم شارك الفيديو مع من تحب.`,
    ];
  } else if (kind === 'mushaf') {
    variants = [
      `يقدّم هذا المشغّل المصحف كاملًا بصوت ${sh}${riwayah ? ` برواية ${riwayah}` : ''}، مرتّبًا سورةً بعد سورة. اختر السورة التي تريدها من القائمة ثم استمع مباشرة، أو حمّل التلاوة للاستماع إليها في أي وقت.`,
      `استمع إلى المصحف كاملًا بصوت ${sh}${riwayah ? ` برواية ${riwayah}` : ''} من خلال مشغّل سريع ومتجاوب يعمل على الهاتف والحاسوب. يمكنك التنقل بين السور والاستماع إلى ما تيسّر منها، مع إمكانية تحميل كل سورة على حدة.`,
      `هنا تجد المصحف كاملًا بصوت ${sh}${riwayah ? ` برواية ${riwayah}` : ''}، مع قائمة بجميع السور وروابط للاستماع والتحميل. ابدأ بالسورة التي تحب، وواصل الاستماع تلاوةً بعد تلاوة.`,
    ];
  } else if (kind === 'other') {
    variants = [
      `يقدّم هذا التسجيل ${topicPart || 'مادة صوتية مختارة'}${reciter ? ` للشيخ ${reciter}` : ''}، في تسجيل هادئ مناسب للاستماع في البيت أو أثناء الطريق. شغّل التسجيل من المشغّل أدناه أو حمّله للاستماع إليه لاحقًا.`,
      `استمع إلى ${topicPart || 'هذا التسجيل'}${reciter ? ` مع ${sh}` : ''}، بأداء واضح ومؤثر. يمكنك الاستماع مباشرة أو تحميل الملف للاستماع إليه في أي وقت دون اتصال.`,
      `تسجيل صوتي ${topicPart ? `بعنوان ${topicPart} ` : ''}${reciter ? `بصوت ${sh}` : ''}، اخترنا له مشغّلًا بسيطًا وسريعًا يعمل على جميع الأجهزة. استمع الآن أو حمّل الملف للرجوع إليه متى شئت.`,
    ];
  } else {
    variants = [
      `استمع إلى تلاوة خاشعة ${surahPart}بصوت ${sh}، بأداء هادئ يجمع بين جمال الصوت وحسن التجويد. يمكنك تشغيل التلاوة مباشرة من المشغّل أدناه أو تحميلها للاستماع إليها في أي وقت.`,
      `تلاوة مؤثرة ${surahPart}بصوت ${sh}، تبعث في القلب السكينة وتدعو إلى التدبر. شغّل التلاوة من المشغّل المدمج، أو حمّلها للاستماع إليها دون اتصال بالإنترنت.`,
      `هذه تلاوة ${surahPart}بصوت ${sh}، ضمن مجموعة التلاوات الخاشعة على موقع قرآن فويس. استمع إليها الآن، وشاركها مع من تحب لتعمّ الفائدة.`,
      `استمع إلى القرآن الكريم ${surahPart}بصوت ${sh} في تسجيل واضح ومريح. المشغّل يعمل على الهاتف والحاسوب، ويمكنك تحميل التلاوة بضغطة واحدة.`,
    ];
  }
  return pick(variants, hash32(`${seed}:intro`));
}

export function bodyText(analysis, seed) {
  const { reciter, surah, kind, riwayah, videoTitle, topic } = analysis;
  const sh = reciter ? `الشيخ ${reciter}` : 'هذا القارئ';
  const surahPart = surah ? `سورة ${surah}` : 'هذه التلاوة';
  let variants;
  if (kind === 'empty') {
    variants = [
      'يمكنك الوصول إلى جميع التلاوات من قسم القرآن في الموقع، حيث تجد المصحف كاملًا وأصوات القراء مرتبة. اختر السورة أو القارئ الذي يناسبك، ثم استمع في أي وقت ومن أي جهاز.',
      'نحرص على تحديث الصفحات وإضافة روابط الاستماع والتحميل باستمرار. إن لم تجد ما تبحث عنه في هذه الصفحة، فتفضل بزيارة قسم القرآن أو تواصل معنا عبر نموذج الاتصال.',
    ];
  } else if (kind === 'video') {
    variants = [
      `هذا الفيديو ${videoTitle ? `بعنوان «${videoTitle}» ` : ''}مناسب للمشاهدة الفردية أو الجماعية، ويمكن تشغيله على الهاتف والحاسوب دون تسجيل. احرص على مشاهدته في مكان هادئ، وتأمل ما فيه من معانٍ ودروس نافعة.`,
      `يوفر المشغّل أدناه مشاهدة مريحة مع إمكانية ملء الشاشة وضبط الصوت. يمكنك إيقاف الفيديو والعودة إليه لاحقًا، أو مشاركته مع من تحب عبر رابط الصفحة.`,
      `${topic ? `يتناول هذا المقطع ${topic} ` : 'يقدّم هذا المقطع مادة مرئية مختارة '}بأسلوب واضح ومباشر. خذ وقتك في المشاهدة، ودوّن ما تستفيده لتعود إليه، واجعلها عادةً قصيرة ثابتة.`,
    ];
  } else if (kind === 'mushaf') {
    variants = [
      `يمكّنك هذا المشغّل من التنقل بين سور المصحف كاملة دون مغادرة الصفحة، مع إمكانية تحميل كل سورة على حدة. اختر السورة من القائمة، ثم استمع بتأنٍّ وتدبّر، واجعل لك وردًا يوميًا ثابتًا من كتاب الله.`,
      `المصحف كاملًا بصوت ${sh}${riwayah ? ` برواية ${riwayah}` : ''} مرتبًا سورةً بعد سورة، ليكون مرجعًا سهلًا للاستماع المتواصل أو لحفظ سورة بعينها. يمكنك إيقاف التشغيل والعودة إليه في أي وقت، والاستفادة من رابط التحميل عند الحاجة.`,
      `هذا التسجيل الطويل مناسب للاستماع في البيت أو أثناء العمل أو قبل النوم، ويجمع بين وضوح الصوت وحسن الأداء. ابدأ بالسورة التي تحب، ثم تابع ما تيسّر لك، وتذكّر أن الاستماع المتدبر باب من أبواب الانتفاع بالقرآن.`,
    ];
  } else if (kind === 'other') {
    variants = [
      `هذا التسجيل مناسب للاستماع الفردي أو الجماعي، ويمكن تشغيله في البيت أو أثناء الطريق. احرص على سماعه في مكان هادئ، وتأمّل ما فيه من معانٍ ودروس نافعة، ثم شاركه مع من تحب.`,
      `اخترنا لهذا التسجيل مشغّلًا بسيطًا يعمل على الهاتف والحاسوب، مع إمكانية التحميل للاستماع دون اتصال. خذ وقتك في سماعه، ودوّن ما تستفيده منه لتعود إليه لاحقًا.`,
      `يمكنك الاستماع إلى ${topic ? `«${topic}» ` : surahPart}${reciter ? `بصوت ${sh}` : ''} في أي وقت، وإعادة تشغيل المقاطع التي تريد التركيز عليها. اجعل الاستماع عادةً يومية قصيرة، فالقليل الدائم خير من الكثير المنقطع.`,
    ];
  } else {
    variants = [
      `تأتي هذه التلاوة ضمن اهتمام الموقع بنشر أصوات القراء الذين يجمعون بين حسن الصوت وإتقان الأحكام. استمع إليها بتأنٍّ، وتدبّر معاني الآيات، واجعل لها وقتًا ثابتًا في يومك.`,
      `تكشف هذه التلاوة عن جمال الأداء في ${surahPart}، مع وضوح في المخارج وترتيل هادئ يعين على التدبر. يمكنك إعادة الاستماع إلى المواضع التي تحب، أو حفظ السورة بالتزامن مع الصوت.`,
      `الاستماع إلى القرآن عبادة قلبية قبل أن يكون متعة سمعية؛ فاجعل نيتك التدبر والعمل. يمكنك تشغيل التلاوة أكثر من مرة، ومقارنة الأداء بين القراء، والاستفادة من رابط التحميل للرجوع إليها لاحقًا.`,
      `إن كنت تبحث عن تلاوة تعينك على السكينة والخشوع، فهذه الصفحة تجمع لك تسجيلًا واضحًا بصوت ${sh}. شغّله في وقت فراغك، وأعطِ نفسك دقائق من الإنصات والتفكر في كلام الله.`,
    ];
  }
  return pick(variants, hash32(`${seed}:body`));
}

export function bioSection(analysis) {
  const bio = analysis.bio;
  if (!bio?.extract) return '';
  const name = escapeHtml(bio.title || analysis.reciter || '');
  const url = escapeAttr(bio.url || '');
  return `<section class="article-bio" aria-label="نبذة عن القارئ">
  <h2>نبذة عن ${name}</h2>
  <p>${escapeHtml(clamp(bio.extract, 620))}</p>
  <p class="article-bio__source">المصدر: <a href="${url}" target="_blank" rel="noopener nofollow">ويكيبيديا — ${name}</a></p>
</section>`;
}

export function outroText(analysis, seed) {
  const variants = [
    'ختامًا، نسأل الله أن ينفعنا بما سمعنا وأن يجعل القرآن ربيع قلوبنا. شارك التلاوة مع من تحب، وتابع المزيد من السور والأصوات عبر قسم القرآن في الموقع.',
    'ختامًا، إن وجدت في هذه التلاوة سكينةً للقلب فاحفظ الصفحة وشاركها مع أهلك وأصدقائك. يمكنك الانتقال إلى قسم القرآن للاستماع إلى سور أخرى بأصوات مختارة.',
    'ختامًا، لا تنسَ الدعاء لمن قرأ ولكل من ساهم في نشر كتاب الله. زُر قسم القرآن للاستماع إلى المزيد، أو تصفّح الأصوات القرآنية لتختار القارئ الذي تحب.',
    'ختامًا، جعل الله القرآن أنسًا لقلوبنا وشفاءً لصدورنا. استمع إلى تلاوات أخرى من قسم القرآن، وشارك هذه الصفحة مع من يبحث عن تلاوة هادئة.',
  ];
  return pick(variants, hash32(`${seed}:outro`));
}

export function pick(list, seed) {
  if (!Array.isArray(list) || !list.length) return '';
  return list[seed % list.length];
}

export function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < String(s).length; i++) {
    h ^= String(s).charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function compact(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function cleanReciter(name) {
  return String(name || '')
    .replace(/^(?:القارئ|الشيخ|الدكتور|د\.)\s+/i, '')
    .replace(/\s*(?:[-–|].*)$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function reciterFromTitle(title) {
  const prefix = String(title || '').split(/\s*[|∆]\s*/)[0].trim();
  if (!prefix || prefix.length > 40 || NOISE.test(prefix)) return '';
  return prefix;
}

function reciterFromCategories(categories = []) {
  for (const c of categories) {
    const name = String(c.name || '').trim();
    if (name && name.length <= 40 && !NOISE.test(name)) return name;
  }
  return '';
}

function cleanTopic(title, reciter = '') {
  let t = cleanTitleText(title)
    .replace(/^الموقع الرسمي\s+(?:للشيخ|للدكتور|للقارئ)\s+[^-–|]+[-–|]\s*/i, '')
    .replace(/^\d+\s*[-.)]\s*/, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s*[|∆]\s*/g, ' — ')
    .replace(/\s+/g, ' ')
    .trim();
  if (reciter) {
    t = t.replace(new RegExp(escapeRe(reciter), 'gi'), ' ');
    t = t.replace(/\bالشيخ\b|\bالقارئ\b/g, ' ');
    t = t.replace(/\s*[—–|-]\s*$/g, '').replace(/^[\s—–|-]+/g, '').replace(/\s+/g, ' ').trim();
  }
  return t.length >= 12 ? t : '';
}

function cleanTitleText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/&nbsp;|&amp;/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–|،:]+|[\s\-–|،:]+$/g, '')
    .trim();
}

function titleIncludes(text, name) {
  return compact(text).includes(compact(name));
}

function clamp(s, max) {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(s) { return escapeHtml(s).replace(/'/g, '&#39;'); }
