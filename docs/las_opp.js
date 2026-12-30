// Låser opp den krypterte filen med WebCrypto. Alt skjer i nettleseren.
// Bruker bare funksjoner som finnes i alle nyere nettlesere.

// Gjør frasen om til et nøkkelobjekt som nettleseren ikke lar noen lese ut igjen.
export function importPassphrase(passphrase) {
  const phrase = new TextEncoder().encode(passphrase.normalize("NFC").trim());
  return crypto.subtle.importKey("raw", phrase, "PBKDF2", false, ["deriveKey"]);
}

// Gir innholdet i filen. Feil frase gir en feil med navnet «OperationError».
export async function lasOpp(box, passphraseKey) {
  if (box?.format !== "garmin-dashboard-1") throw new Error("ukjent filformat");
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: bytes(box.salt), iterations: box.iterations },
    passphraseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const zipped = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(box.iv) }, key, bytes(box.data));
  const stream = new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}
