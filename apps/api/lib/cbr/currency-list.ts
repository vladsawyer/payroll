/**
 * Committed STATIC fallback dictionary for cbr_currencies (G-17, step 3).
 *
 * The seed prefers the live CBR feed (derives codes + ru names), but when the
 * feed is unreachable it falls back to THIS list so a fresh DB / offline
 * migration still gets a populated, deterministic currency dictionary. RUB is
 * injected separately (the feed omits it). "52" is a soft target — this list is
 * the offline floor, the live feed is the source of truth.
 */
export type CbrCurrencyEntry = { code: string; name: string };

export const CBR_CURRENCY_LIST: readonly CbrCurrencyEntry[] = [
  { code: 'AUD', name: 'Австралийский доллар' },
  { code: 'AZN', name: 'Азербайджанский манат' },
  { code: 'AMD', name: 'Армянских драмов' },
  { code: 'BYN', name: 'Белорусский рубль' },
  { code: 'BGN', name: 'Болгарский лев' },
  { code: 'BRL', name: 'Бразильский реал' },
  { code: 'HUF', name: 'Венгерских форинтов' },
  { code: 'VND', name: 'Вьетнамских донгов' },
  { code: 'HKD', name: 'Гонконгских долларов' },
  { code: 'GEL', name: 'Грузинский лари' },
  { code: 'DKK', name: 'Датская крона' },
  { code: 'AED', name: 'Дирхам ОАЭ' },
  { code: 'USD', name: 'Доллар США' },
  { code: 'EUR', name: 'Евро' },
  { code: 'EGP', name: 'Египетских фунтов' },
  { code: 'INR', name: 'Индийских рупий' },
  { code: 'IDR', name: 'Индонезийских рупий' },
  { code: 'KZT', name: 'Казахстанских тенге' },
  { code: 'CAD', name: 'Канадский доллар' },
  { code: 'QAR', name: 'Катарский риал' },
  { code: 'KGS', name: 'Киргизских сомов' },
  { code: 'CNY', name: 'Китайский юань' },
  { code: 'KWD', name: 'Кувейтский динар' },
  { code: 'MDL', name: 'Молдавских леев' },
  { code: 'NZD', name: 'Новозеландский доллар' },
  { code: 'NOK', name: 'Норвежских крон' },
  { code: 'PLN', name: 'Польский злотый' },
  { code: 'RON', name: 'Румынский лей' },
  { code: 'XDR', name: 'СДР (специальные права заимствования)' },
  { code: 'SGD', name: 'Сингапурский доллар' },
  { code: 'TJS', name: 'Таджикских сомони' },
  { code: 'THB', name: 'Таиландских батов' },
  { code: 'TRY', name: 'Турецкая лира' },
  { code: 'TMT', name: 'Новый туркменский манат' },
  { code: 'UZS', name: 'Узбекских сумов' },
  { code: 'UAH', name: 'Украинских гривен' },
  { code: 'GBP', name: 'Фунт стерлингов' },
  { code: 'CZK', name: 'Чешских крон' },
  { code: 'SEK', name: 'Шведских крон' },
  { code: 'CHF', name: 'Швейцарский франк' },
  { code: 'RSD', name: 'Сербских динаров' },
  { code: 'ZAR', name: 'Южноафриканских рэндов' },
  { code: 'KRW', name: 'Вон Республики Корея' },
  { code: 'JPY', name: 'Японских иен' },
  { code: 'BHD', name: 'Бахрейнский динар' },
  { code: 'NGN', name: 'Нигерийских найр' },
  { code: 'OMR', name: 'Оманский риал' },
  { code: 'MMK', name: 'Мьянманских кьятов' },
  { code: 'ALL', name: 'Албанских леков' },
  { code: 'DZD', name: 'Алжирских динаров' },
  { code: 'ETB', name: 'Эфиопских быров' },
];

/** RUB is the implicit base; the feed never lists it, so the seed injects it. */
export const RUB_ENTRY: CbrCurrencyEntry = { code: 'RUB', name: 'Российский рубль' };
