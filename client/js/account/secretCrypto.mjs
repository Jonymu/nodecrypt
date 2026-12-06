// Secret Chat 密码学原语 / Secret Chat crypto primitives
//
// P-256 ECDH + HKDF-SHA256 -> AES-256-GCM。公钥经服务器转发，服务器看不到明文；
// 需要更强认证时由用户比对指纹。

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function b64(bytes) {
	return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function fromB64(value) {
	const binary = atob(value);
	const out = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
	return out;
}

export async function generateKeyPair() {
	return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
}

export async function exportPublicKey(pair) {
	return b64(await crypto.subtle.exportKey('raw', pair.publicKey));
}

export async function deriveSessionKey(privateKey, peerPublicB64, sessionId) {
	const peerPublic = await crypto.subtle.importKey(
		'raw',
		fromB64(peerPublicB64),
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		[]
	);
	const shared = await crypto.subtle.deriveBits(
		{ name: 'ECDH', public: peerPublic },
		privateKey,
		256
	);
	const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
	const bits = new Uint8Array(await crypto.subtle.deriveBits({
		name: 'HKDF',
		hash: 'SHA-256',
		salt: encoder.encode(String(sessionId)),
		info: encoder.encode('nodecrypt-secret-v1')
	}, hkdf, 256));
	return {
		rawKey: b64(bits),
		key: await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt'])
	};
}

export async function importRawKey(rawKeyB64) {
	return crypto.subtle.importKey('raw', fromB64(rawKeyB64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptText(key, text) {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const ciphertext = await crypto.subtle.encrypt(
		{ name: 'AES-GCM', iv },
		key,
		encoder.encode(String(text))
	);
	return { iv: b64(iv), ciphertext: b64(ciphertext) };
}

export async function decryptText(key, ivB64, ciphertextB64) {
	const plaintext = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: fromB64(ivB64) },
		key,
		fromB64(ciphertextB64)
	);
	return decoder.decode(plaintext);
}

// 双方公钥排序后哈希，取前 8 个十六进制字符供带外比对
export async function fingerprint(publicA, publicB) {
	const ordered = [String(publicA), String(publicB)].sort().join('|');
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(ordered)));
	return Array.from(digest.slice(0, 4)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
