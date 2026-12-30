// Låser opp den krypterte filen med WebCrypto, slik nettsiden skal gjøre senere.
// Bruker bare funksjoner som finnes i alle nyere nettlesere.
export async function lasOpp(box, passphrase) {
  if (box.format !== "garmin-dashboard-1") throw new Error("ukjent filformat");
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  const phrase = new TextEncoder().encode(passphrase.normalize("NFC").trim());
  const base = await crypto.subtle.importKey("raw", phrase, "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: bytes(box.salt), iterations: box.iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  // Feil frase gir en feil her.
  const zipped = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes(box.iv) }, key, bytes(box.data));
  const stream = new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).json();
}
