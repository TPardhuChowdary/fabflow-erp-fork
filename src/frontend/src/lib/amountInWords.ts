// Indian-system amount in words ("Two Lakh Fifty Thousand Only"). The one
// implementation for every printed document (invoice, quotation, company PO).

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

function words(n: number): string[] {
  if (n === 0) return [];
  if (n < 20) return [ONES[n]];
  if (n < 100) return [TENS[Math.floor(n / 10)], ...words(n % 10)];
  if (n < 1000)
    return [ONES[Math.floor(n / 100)], "Hundred", ...words(n % 100)];
  if (n < 100000)
    return [...words(Math.floor(n / 1000)), "Thousand", ...words(n % 1000)];
  if (n < 10000000)
    return [...words(Math.floor(n / 100000)), "Lakh", ...words(n % 100000)];
  return [...words(Math.floor(n / 10000000)), "Crore", ...words(n % 10000000)];
}

export function amountInWords(amount: number): string {
  // Whole paise first, so 1.999 carries to "Two" instead of "One … 100 Paise".
  const totalPaise = Math.round((Number.isFinite(amount) ? amount : 0) * 100);
  const rupees = words(Math.floor(totalPaise / 100)).join(" ") || "Zero";
  const paise = totalPaise % 100;
  return `${rupees}${paise ? ` and ${words(paise).join(" ")} Paise` : ""} Only`;
}
