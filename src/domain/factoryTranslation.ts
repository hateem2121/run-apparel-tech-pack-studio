import type { FactoryComment } from './factoryCommentSchemas';

export type PortalLanguageCode = 'en' | 'zh' | 'vi' | 'tr' | 'ur' | 'es';

type PortalTextDirection = 'ltr' | 'rtl';

export interface PortalLanguageOption {
  code: PortalLanguageCode;
  label: string;
  nativeLabel: string;
  dir: PortalTextDirection;
}

export const PORTAL_LANGUAGES: readonly PortalLanguageOption[] = [
  { code: 'en', label: 'English (Original)', nativeLabel: 'English', dir: 'ltr' },
  { code: 'zh', label: 'Chinese (Simplified)', nativeLabel: '中文', dir: 'ltr' },
  { code: 'vi', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', dir: 'ltr' },
  { code: 'tr', label: 'Turkish', nativeLabel: 'Türkçe', dir: 'ltr' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', dir: 'rtl' },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', dir: 'ltr' },
] as const;

const PORTAL_LANGUAGE_DIR: Record<PortalLanguageCode, PortalTextDirection> = {
  en: 'ltr',
  zh: 'ltr',
  vi: 'ltr',
  tr: 'ltr',
  ur: 'rtl',
  es: 'ltr',
};

export function portalLangProps(lang: PortalLanguageCode): { lang: PortalLanguageCode; dir: PortalTextDirection } {
  return { lang, dir: PORTAL_LANGUAGE_DIR[lang] };
}

type NonEnglishLanguage = Exclude<PortalLanguageCode, 'en'>;

const PLACE_NAME_TRANSLATIONS: Record<NonEnglishLanguage, Record<string, string>> = {
  zh: {
    style: '款式与尺码',
    measurements: '尺寸规格表',
    materials: '面料、辅料与颜色',
    sewing: '缝制工艺、印花与标签',
    drawings: '平面款式图与文件',
    markets: '销售市场与合规标准',
    samples: '样衣评审与工厂批注',
    check: '检查与发送',
    costing: '成本核算（仅内部员工）',
  },
  vi: {
    style: 'Kiểu dáng và cỡ số',
    measurements: 'Bảng thông số đo',
    materials: 'Nguyên phụ liệu và màu sắc',
    sewing: 'Kỹ thuật may, hình in và nhãn mác',
    drawings: 'Bản vẽ kỹ thuật và tệp',
    markets: 'Thị trường và quy định',
    samples: 'Mẫu thử và phản hồi xưởng',
    check: 'Kiểm tra và gửi đi',
    costing: 'Tính giá thành (chỉ nhân viên)',
  },
  tr: {
    style: 'Model ve bedenler',
    measurements: 'Ölçü tablosu',
    materials: 'Kumaş, aksesuar ve renkler',
    sewing: 'Dikiş, baskı ve etiketler',
    drawings: 'Teknik çizimler ve dosyalar',
    markets: 'Pazarlar ve standartlar',
    samples: 'Numuneler ve fabrika yorumları',
    check: 'Kontrol et ve gönder',
    costing: 'Maliyetlendirme (yalnızca personel)',
  },
  ur: {
    style: 'اسٹائل اور سائز',
    measurements: 'پیمائش کا چارٹ',
    materials: 'کپڑا، ٹرمز اور رنگ',
    sewing: 'سلائی، پرنٹ اور لیبلز',
    drawings: 'ڈرائنگز اور فائلیں',
    markets: 'مارکیٹس اور قوانین',
    samples: 'سیمپلز اور فیکٹری تبصرے',
    check: 'چیک کریں اور بھیجیں',
    costing: 'لاگت (صرف اسٹاف)',
  },
  es: {
    style: 'Estilo y tallas',
    measurements: 'Tabla de medidas',
    materials: 'Materiales, avíos y colores',
    sewing: 'Confección, estampados y etiquetas',
    drawings: 'Dibujos técnicos y archivos',
    markets: 'Mercados y normativas',
    samples: 'Muestras y comentarios de fábrica',
    check: 'Revisar y enviar',
    costing: 'Costos (solo personal)',
  },
};

const UI_LABEL_TRANSLATIONS: Record<NonEnglishLanguage, Record<string, string>> = {
  zh: {
    factoryTitle: '工厂评论与问答',
    factoryHelp: '与品牌团队就当前提交版本进行实时讨论，原文始终以英文保存。',
    statusOpen: '等待回复',
    statusAnswered: '已回复',
    statusResolved: '已解决',
    writeComment: '发表工厂评论',
    replyPlaceholder: '输入回复，使用 @ 提及成员…',
    postReply: '发送回复',
    showOriginal: '查看英文原文',
    showTranslated: '查看译文',
    translatedNotice: '显示译文（已保留英文原文，不会修改技术包存档）',
    topicGeneral: '常规',
    topicMeasurements: '尺寸规格',
    topicMaterials: '面料与辅料',
    topicColours: '颜色',
    topicArtwork: '印花与标签',
    topicSewing: '缝制与包装',
  },
  vi: {
    factoryTitle: 'Bình luận từ xưởng may',
    factoryHelp:
      'Trao đổi trực tiếp với đội ngũ thương hiệu trên phiên bản đã gửi. Bản gốc tiếng Anh luôn được giữ nguyên.',
    statusOpen: 'Đang chờ trả lời',
    statusAnswered: 'Đã trả lời',
    statusResolved: 'Đã giải quyết',
    writeComment: 'Viết bình luận xưởng',
    replyPlaceholder: 'Viết trả lời, dùng @ để gắn thẻ thành viên…',
    postReply: 'Gửi trả lời',
    showOriginal: 'Xem bản gốc tiếng Anh',
    showTranslated: 'Xem bản dịch',
    translatedNotice: 'Đang hiển thị bản dịch (văn bản tiếng Anh gốc vẫn được giữ nguyên)',
    topicGeneral: 'Chung',
    topicMeasurements: 'Thông số đo',
    topicMaterials: 'Nguyên phụ liệu',
    topicColours: 'Màu sắc',
    topicArtwork: 'Hình in & nhãn mác',
    topicSewing: 'May & đóng gói',
  },
  tr: {
    factoryTitle: 'Fabrika yorumları',
    factoryHelp: 'Gönderilen sürüm hakkında marka ekibiyle canlı görüşün. İngilizce kaynak metin korunur.',
    statusOpen: 'Yanıt bekleniyor',
    statusAnswered: 'Yanıtlandı',
    statusResolved: 'Çözüldü',
    writeComment: 'Fabrika yorumu yaz',
    replyPlaceholder: 'Yanıt yazın, ekip üyesi etiketlemek için @ kullanın…',
    postReply: 'Yanıt gönder',
    showOriginal: 'Orijinal İngilizceyi göster',
    showTranslated: 'Çeviriyi göster',
    translatedNotice: 'Çeviri görüntüleniyor (orijinal İngilizce kayıt korunur)',
    topicGeneral: 'Genel',
    topicMeasurements: 'Ölçüler',
    topicMaterials: 'Kumaş ve aksesuarlar',
    topicColours: 'Renkler',
    topicArtwork: 'Baskı ve etiketler',
    topicSewing: 'Dikiş ve paketleme',
  },
  ur: {
    factoryTitle: 'فیکٹری کے تبصرے',
    factoryHelp: 'جمع شدہ ورژن پر برانڈ ٹیم کے ساتھ براہ راست بات چیت کریں۔ اصل انگریزی متن محفوظ رہتا ہے۔',
    statusOpen: 'جواب کا انتظار ہے',
    statusAnswered: 'جواب دیا گیا',
    statusResolved: 'حل ہو گیا',
    writeComment: 'فیکٹری تبصرہ لکھیں',
    replyPlaceholder: 'جواب لکھیں، کسی رکن کو ٹیگ کرنے کے لیے @ استعمال کریں…',
    postReply: 'جواب بھیجیں',
    showOriginal: 'اصل انگریزی دکھائیں',
    showTranslated: 'ترجمہ دکھائیں',
    translatedNotice: 'ترجمہ دکھایا جا رہا ہے (اصل انگریزی محفوظ ہے)',
    topicGeneral: 'عمومی',
    topicMeasurements: 'پیمائش',
    topicMaterials: 'کپڑا اور ٹرمز',
    topicColours: 'رنگ',
    topicArtwork: 'پرنٹ اور لیبلز',
    topicSewing: 'سلائی اور پیکنگ',
  },
  es: {
    factoryTitle: 'Comentarios de fábrica',
    factoryHelp:
      'Intercambia comentarios en vivo con el equipo de marca sobre la revisión enviada. El texto original en inglés se conserva.',
    statusOpen: 'Esperando respuesta',
    statusAnswered: 'Respondido',
    statusResolved: 'Resuelto',
    writeComment: 'Escribir comentario de fábrica',
    replyPlaceholder: 'Escribe una respuesta, usa @ para mencionar…',
    postReply: 'Enviar respuesta',
    showOriginal: 'Ver inglés original',
    showTranslated: 'Ver traducción',
    translatedNotice: 'Mostrando traducción (el texto original en inglés permanece intacto)',
    topicGeneral: 'General',
    topicMeasurements: 'Medidas',
    topicMaterials: 'Materiales y avíos',
    topicColours: 'Colores',
    topicArtwork: 'Estampados y etiquetas',
    topicSewing: 'Confección y empaque',
  },
};

/**
 * Apparel and tech-pack phrase dictionary used for deterministic, offline-safe,
 * display-only translation of factory comments and brand replies.
 */
const PHRASE_GLOSSARY: Record<NonEnglishLanguage, Array<[RegExp, string]>> = {
  zh: [
    [/\bplease confirm\b/gi, '请确认'],
    [/\bcan you confirm\b/gi, '能否确认'],
    [/\bplease check\b/gi, '请检查'],
    [/\bchest width\b/gi, '胸宽'],
    [/\bbody length\b/gi, '衣长'],
    [/\bsleeve length\b/gi, '袖长'],
    [/\bshoulder width\b/gi, '肩宽'],
    [/\bwaist width\b/gi, '腰宽'],
    [/\bhem width\b/gi, '下摆宽'],
    [/\btolerance\b/gi, '公差'],
    [/\bseam allowance\b/gi, '缝份'],
    [/\bstitch density\b/gi, '针距'],
    [/\bzipper\b/gi, '拉链'],
    [/\blining\b/gi, '里布'],
    [/\bfabric\b/gi, '面料'],
    [/\bcolour\b|\bcolor\b/gi, '颜色'],
    [/\bsample\b/gi, '样衣'],
    [/\bmeasurements?\b/gi, '尺寸'],
    [/\bapproved\b/gi, '已批准'],
    [/\bupdated\b/gi, '已更新'],
    [/\bwide\b/gi, '偏宽'],
    [/\btight\b/gi, '偏紧'],
  ],
  vi: [
    [/\bplease confirm\b/gi, 'vui lòng xác nhận'],
    [/\bcan you confirm\b/gi, 'bạn có thể xác nhận'],
    [/\bplease check\b/gi, 'vui lòng kiểm tra'],
    [/\bchest width\b/gi, 'rộng ngực'],
    [/\bbody length\b/gi, 'dài thân'],
    [/\bsleeve length\b/gi, 'dài tay'],
    [/\bshoulder width\b/gi, 'rộng vai'],
    [/\bwaist width\b/gi, 'rộng eo'],
    [/\bhem width\b/gi, 'rộng gấu'],
    [/\btolerance\b/gi, 'dung sai'],
    [/\bseam allowance\b/gi, 'đường may'],
    [/\bzipper\b/gi, 'khóa kéo'],
    [/\blining\b/gi, 'vải lót'],
    [/\bfabric\b/gi, 'vải chính'],
    [/\bcolour\b|\bcolor\b/gi, 'màu sắc'],
    [/\bsample\b/gi, 'mẫu'],
    [/\bmeasurements?\b/gi, 'thông số đo'],
    [/\bapproved\b/gi, 'đã duyệt'],
    [/\bupdated\b/gi, 'đã cập nhật'],
  ],
  tr: [
    [/\bplease confirm\b/gi, 'lütfen onaylayın'],
    [/\bcan you confirm\b/gi, 'onaylayabilir misiniz'],
    [/\bplease check\b/gi, 'lütfen kontrol edin'],
    [/\bchest width\b/gi, 'göğüs genişliği'],
    [/\bbody length\b/gi, 'boy uzunluğu'],
    [/\bsleeve length\b/gi, 'kol boyu'],
    [/\bshoulder width\b/gi, 'omuz genişliği'],
    [/\bwaist width\b/gi, 'bel genişliği'],
    [/\bhem width\b/gi, 'etek genişliği'],
    [/\btolerance\b/gi, 'tolerans'],
    [/\bseam allowance\b/gi, 'dikiş payı'],
    [/\bzipper\b/gi, 'fermuar'],
    [/\blining\b/gi, 'astar'],
    [/\bfabric\b/gi, 'kumaş'],
    [/\bcolour\b|\bcolor\b/gi, 'renk'],
    [/\bsample\b/gi, 'numune'],
    [/\bmeasurements?\b/gi, 'ölçü'],
    [/\bapproved\b/gi, 'onaylandı'],
    [/\bupdated\b/gi, 'güncellendi'],
  ],
  ur: [
    [/\bplease confirm\b/gi, 'براہ کرم تصدیق کریں'],
    [/\bcan you confirm\b/gi, 'کیا آپ تصدیق کر سکتے ہیں'],
    [/\bplease check\b/gi, 'براہ کرم چیک کریں'],
    [/\bchest width\b/gi, 'سینے کی چوڑائی'],
    [/\bbody length\b/gi, 'لمبائی'],
    [/\bsleeve length\b/gi, 'آستین کی لمبائی'],
    [/\bshoulder width\b/gi, 'کندھے کی چوڑائی'],
    [/\bwaist width\b/gi, 'کمر کی چوڑائی'],
    [/\btolerance\b/gi, 'ٹولرنس'],
    [/\bzipper\b/gi, 'زپ'],
    [/\blining\b/gi, 'استر'],
    [/\bfabric\b/gi, 'کپڑا'],
    [/\bcolour\b|\bcolor\b/gi, 'رنگ'],
    [/\bsample\b/gi, 'سیمپل'],
    [/\bmeasurements?\b/gi, 'پیمائش'],
    [/\bapproved\b/gi, 'منظور شدہ'],
    [/\bupdated\b/gi, 'اپ ڈیٹ شدہ'],
  ],
  es: [
    [/\bplease confirm\b/gi, 'por favor confirme'],
    [/\bcan you confirm\b/gi, 'puede confirmar'],
    [/\bplease check\b/gi, 'por favor revise'],
    [/\bchest width\b/gi, 'ancho de pecho'],
    [/\bbody length\b/gi, 'largo de cuerpo'],
    [/\bsleeve length\b/gi, 'largo de manga'],
    [/\bshoulder width\b/gi, 'ancho de hombro'],
    [/\bwaist width\b/gi, 'ancho de cintura'],
    [/\bhem width\b/gi, 'ancho de bajo'],
    [/\btolerance\b/gi, 'tolerancia'],
    [/\bseam allowance\b/gi, 'margen de costura'],
    [/\bzipper\b/gi, 'cremallera'],
    [/\blining\b/gi, 'forro'],
    [/\bfabric\b/gi, 'tejido'],
    [/\bcolour\b|\bcolor\b/gi, 'color'],
    [/\bsample\b/gi, 'muestra'],
    [/\bmeasurements?\b/gi, 'medidas'],
    [/\bapproved\b/gi, 'aprobado'],
    [/\bupdated\b/gi, 'actualizado'],
  ],
};

const TOPIC_MAP: Record<string, string> = {
  General: 'topicGeneral',
  Measurements: 'topicMeasurements',
  'Materials & trims': 'topicMaterials',
  Colours: 'topicColours',
  'Artwork & labels': 'topicArtwork',
  'Sewing & packing': 'topicSewing',
};

const LANGUAGE_BADGES: Record<NonEnglishLanguage, string> = {
  zh: '中文',
  vi: 'VI',
  tr: 'TR',
  ur: 'اردو',
  es: 'ES',
};

export function translatePlaceHeading(place: string, fallbackEnglish: string, lang: PortalLanguageCode): string {
  if (lang === 'en') return fallbackEnglish;
  return PLACE_NAME_TRANSLATIONS[lang][place] ?? fallbackEnglish;
}

export function translateFactoryUiLabel(
  key: keyof typeof UI_LABEL_TRANSLATIONS.zh,
  fallbackEnglish: string,
  lang: PortalLanguageCode,
): string {
  if (lang === 'en') return fallbackEnglish;
  return UI_LABEL_TRANSLATIONS[lang][key] ?? fallbackEnglish;
}

export function translateFactoryStatus(status: FactoryComment['status'], lang: PortalLanguageCode): string {
  if (lang === 'en') {
    if (status === 'open') return 'Waiting for a reply';
    if (status === 'answered') return 'Answered';
    return 'Resolved';
  }
  const key = status === 'open' ? 'statusOpen' : status === 'answered' ? 'statusAnswered' : 'statusResolved';
  return UI_LABEL_TRANSLATIONS[lang][key];
}

export function translateTopicLabel(topic: string, lang: PortalLanguageCode): string {
  if (lang === 'en') return topic;
  const mappedKey = TOPIC_MAP[topic];
  if (mappedKey) {
    return UI_LABEL_TRANSLATIONS[lang][mappedKey as keyof typeof UI_LABEL_TRANSLATIONS.zh] ?? topic;
  }
  return translateFactoryText(topic, lang);
}

export function getPortalLanguageLabel(code: string | null | undefined): string {
  if (!code) return 'Original';
  const normalized = code.toLowerCase().split(/[-_]/)[0];
  const found = PORTAL_LANGUAGES.find((lang) => lang.code === normalized);
  if (found) {
    return found.code === 'en' ? 'English' : found.label;
  }
  return code;
}

/**
 * Protects @mentions, POM-* codes, and numeric measurement tokens (e.g. "1.5 cm", "+/- 0.5 in", "320 gsm", '3/4"')
 * with deterministic placeholders before sending text to an external machine translation provider.
 */
const PROTECTED_TRANSLATION_TOKEN_RE =
  /(@[a-zA-Z0-9._-]+|\bPOM-[A-Z0-9-]{1,32}\b|(?:(?:\+\/-|±|[+-])[ \t]{0,4}\d{1,12}|\b\d{1,12})(?:[./]\d{1,12})?[ \t]{0,4}(?:(?:cm|mm|in|inch|inches|gsm|oz|yd|m|pts?|spi)\b|[%"″]))/gi;

export function protectTranslationTokens(text: string): { protectedText: string; tokens: string[] } {
  const tokens: string[] = [];
  const protectedText = text.replace(PROTECTED_TRANSLATION_TOKEN_RE, (match) => {
    const idx = tokens.push(match) - 1;
    return `[[TP${idx}]]`;
  });
  return { protectedText, tokens };
}

export function restoreTranslationTokens(translatedText: string, tokens: readonly string[]): string {
  if (tokens.length === 0) return translatedText;
  return translatedText.replace(/\[\[\s*TP\s*(\d+)\s*\]\]/gi, (match, indexStr: string) => {
    const idx = Number(indexStr);
    return Number.isInteger(idx) && idx >= 0 && idx < tokens.length ? tokens[idx] : match;
  });
}

/**
 * Display-only translation of factory comment or brand reply text.
 * Preserves @mentions, POM codes (e.g. POM-O01), numbers, and units untouched.
 * Never mutates stored data.
 */
export function translateFactoryText(text: string, lang: PortalLanguageCode): string {
  if (lang === 'en' || !text.trim()) return text;

  const { protectedText, tokens } = protectTranslationTokens(text);

  let translated = protectedText;
  let replacedAny = false;
  for (const [pattern, replacement] of PHRASE_GLOSSARY[lang]) {
    const next = translated.replace(pattern, replacement);
    if (next !== translated) {
      replacedAny = true;
      translated = next;
    }
  }

  translated = restoreTranslationTokens(translated, tokens);

  if (replacedAny) {
    return translated;
  }
  return `[${LANGUAGE_BADGES[lang]}] ${text}`;
}
