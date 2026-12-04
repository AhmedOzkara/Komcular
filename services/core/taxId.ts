// GİB vergi kimlik numarası (10 hane) ve nüfus cüzdanı TCKN (11 hane) sağlama kontrolleri.
// Fiş fotoğrafında tek hanesi yanlış okunan numaraların büyük kısmı bu kontrolden geçemez.

export function isValidVkn(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  let sum = 0;
  for (let index = 0; index < 9; index++) {
    const shifted = (Number(value[index]) + 9 - index) % 10;
    let weighted = (shifted * 2 ** (9 - index)) % 9;
    if (shifted !== 0 && weighted === 0) weighted = 9;
    sum += weighted;
  }
  return (10 - (sum % 10)) % 10 === Number(value[9]);
}

export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const digits = [...value].map(Number);
  const odd = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const even = digits[1] + digits[3] + digits[5] + digits[7];
  const tenth = (((odd * 7 - even) % 10) + 10) % 10;
  const eleventh = digits.slice(0, 10).reduce((sum, digit) => sum + digit, 0) % 10;
  return tenth === digits[9] && eleventh === digits[10];
}

export function isValidTaxId(value: string): boolean {
  return value.length === 10 ? isValidVkn(value) : isValidTckn(value);
}

/**
 * MERSİS numarası "0" + 10 haneli VKN + 5 haneli sıra numarasıdır; fişte VKN'nin ikinci kaynağıdır.
 * Bazı yazar kasalar baştaki sıfırı basmaz (15 hane).
 */
export function vknFromMersis(mersis: string | null | undefined): string | null {
  const digits = mersis?.replace(/[\s.-]/g, "") ?? "";
  const vkn = /^0\d{15}$/.test(digits) ? digits.slice(1, 11) : /^\d{15}$/.test(digits) ? digits.slice(0, 10) : null;
  return vkn && isValidVkn(vkn) ? vkn : null;
}
