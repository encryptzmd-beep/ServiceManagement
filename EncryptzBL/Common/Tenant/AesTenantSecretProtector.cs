using System.Security.Cryptography;
using System.Text;
using EncryptzBL.Common.Security;
using Microsoft.Extensions.Configuration;

namespace EncryptzBL.Common.Tenant
{
    /// <summary>
    /// AES-256 implementation of <see cref="ITenantSecretProtector"/>.
    ///
    /// Keys: "Tenant:SecretKey" (a base64 32-byte key or a passphrase) encrypts. Keys listed in
    /// "Tenant:PreviousSecretKeys" can still decrypt, so the key can be replaced: the
    /// TenantSecretRotationWorker then writes every stored password again with the new key.
    ///
    /// Two stored formats:
    ///   v1  base64( IV(16) || AES-CBC ciphertext )                       — the original format
    ///   v2  "v2:" + key id (16 hex) + ":" + base64( nonce(12) || tag(16) || AES-GCM ciphertext )
    /// v2 names the key it was made with and detects a wrong key, so a rotation can never
    /// give back a garbled password. v2 is written once "Tenant:SecretFormat" is "v2" or a
    /// previous key is configured; until then v1 is written exactly as before, so the previous
    /// API build can still read everything (rollback).
    /// </summary>
    public class AesTenantSecretProtector : ITenantSecretProtector
    {
        public const string KeyPath = "Tenant:SecretKey";
        public const string PreviousKeysPath = "Tenant:PreviousSecretKeys";
        public const string FormatPath = "Tenant:SecretFormat";
        private const string V2Prefix = "v2:";

        private readonly byte[] _key;
        private readonly string _keyId;
        private readonly List<(byte[] Key, string Id)> _previous = new();
        private readonly bool _writeV2;

        public AesTenantSecretProtector(IConfiguration config)
        {
            var raw = config[KeyPath];
            if (string.IsNullOrWhiteSpace(raw))
                throw new InvalidOperationException(
                    "Tenant:SecretKey is not configured. Set it in user-secrets (development) or as the environment variable Tenant__SecretKey (server).");

            _key = DeriveKey(raw);
            _keyId = KeyId(_key);

            foreach (var text in ConfigList.Read(config, PreviousKeysPath))
            {
                var key = DeriveKey(text);
                var id = KeyId(key);
                if (id != _keyId && _previous.All(p => p.Id != id))
                    _previous.Add((key, id));
            }

            _writeV2 = _previous.Count > 0
                || string.Equals(config[FormatPath]?.Trim(), "v2", StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>True while an older key is still configured (a rotation is going on).</summary>
        public bool HasPreviousKeys => _previous.Count > 0;

        /// <summary>Accept a base64 32-byte key, or derive a 32-byte key from a passphrase via SHA-256.</summary>
        public static byte[] DeriveKey(string raw)
        {
            try
            {
                var key = Convert.FromBase64String(raw);
                return key.Length == 32 ? key : SHA256.HashData(Encoding.UTF8.GetBytes(raw));
            }
            catch (FormatException)
            {
                return SHA256.HashData(Encoding.UTF8.GetBytes(raw));
            }
        }

        /// <summary>A short, one-way name of a key (never the key itself).</summary>
        public static string KeyId(byte[] key)
        {
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes("encryptz-tenant-secret-key:" + Convert.ToBase64String(key)));
            return Convert.ToHexString(hash, 0, 8).ToLowerInvariant();
        }

        public string Protect(string plaintext)
        {
            if (string.IsNullOrEmpty(plaintext)) return string.Empty;
            return _writeV2 ? ProtectV2(plaintext) : ProtectV1(plaintext, _key);
        }

        public string Unprotect(string ciphertext)
        {
            if (string.IsNullOrEmpty(ciphertext)) return string.Empty;

            if (ciphertext.StartsWith(V2Prefix, StringComparison.Ordinal))
                return UnprotectV2(ciphertext);

            // v1 does not say which key made it. With one key: exactly as before.
            if (_previous.Count == 0)
                return Encoding.UTF8.GetString(DecryptV1(ciphertext, _key));

            // During a rotation the v1 values were made with an older key: try those first,
            // then the current one; a wrong key fails on the padding or on invalid UTF-8.
            var strict = new UTF8Encoding(false, true);
            Exception? last = null;
            foreach (var key in _previous.Select(p => p.Key).Append(_key))
            {
                try { return strict.GetString(DecryptV1(ciphertext, key)); }
                catch (Exception ex) when (ex is CryptographicException or DecoderFallbackException or ArgumentException)
                {
                    last = ex;
                }
            }
            throw new CryptographicException("The value could not be decrypted with any configured key.", last);
        }

        public bool IsCurrent(string ciphertext)
            => string.IsNullOrEmpty(ciphertext)
               || (ciphertext.StartsWith(V2Prefix + _keyId + ":", StringComparison.Ordinal))
               || (!_writeV2 && !ciphertext.StartsWith(V2Prefix, StringComparison.Ordinal));

        // ── v1: AES-CBC ──────────────────────────────────────────────────

        private static string ProtectV1(string plaintext, byte[] key)
        {
            using var aes = Aes.Create();
            aes.Key = key;
            aes.GenerateIV();

            using var enc = aes.CreateEncryptor();
            var plainBytes = Encoding.UTF8.GetBytes(plaintext);
            var cipher = enc.TransformFinalBlock(plainBytes, 0, plainBytes.Length);

            var result = new byte[aes.IV.Length + cipher.Length];
            Buffer.BlockCopy(aes.IV, 0, result, 0, aes.IV.Length);
            Buffer.BlockCopy(cipher, 0, result, aes.IV.Length, cipher.Length);
            return Convert.ToBase64String(result);
        }

        private static byte[] DecryptV1(string ciphertext, byte[] key)
        {
            var all = Convert.FromBase64String(ciphertext);

            using var aes = Aes.Create();
            aes.Key = key;

            var iv = new byte[16];
            Buffer.BlockCopy(all, 0, iv, 0, iv.Length);
            aes.IV = iv;

            using var dec = aes.CreateDecryptor();
            var cipher = new byte[all.Length - iv.Length];
            Buffer.BlockCopy(all, iv.Length, cipher, 0, cipher.Length);

            return dec.TransformFinalBlock(cipher, 0, cipher.Length);
        }

        // ── v2: AES-GCM with the key id ──────────────────────────────────

        private string ProtectV2(string plaintext)
        {
            var plain = Encoding.UTF8.GetBytes(plaintext);
            var nonce = RandomNumberGenerator.GetBytes(12);
            var tag = new byte[16];
            var cipher = new byte[plain.Length];

            using (var gcm = new AesGcm(_key, tag.Length))
                gcm.Encrypt(nonce, plain, cipher, tag);

            var all = new byte[nonce.Length + tag.Length + cipher.Length];
            Buffer.BlockCopy(nonce, 0, all, 0, nonce.Length);
            Buffer.BlockCopy(tag, 0, all, nonce.Length, tag.Length);
            Buffer.BlockCopy(cipher, 0, all, nonce.Length + tag.Length, cipher.Length);
            return V2Prefix + _keyId + ":" + Convert.ToBase64String(all);
        }

        private string UnprotectV2(string ciphertext)
        {
            var parts = ciphertext.Split(':');
            if (parts.Length != 3)
                throw new CryptographicException("The stored value is not in a known format.");

            var key = parts[1] == _keyId ? _key : _previous.FirstOrDefault(p => p.Id == parts[1]).Key;
            if (key == null)
                throw new CryptographicException("The stored value was encrypted with a key that is no longer configured.");

            var all = Convert.FromBase64String(parts[2]);
            if (all.Length < 28)
                throw new CryptographicException("The stored value is too short.");

            var nonce = all.AsSpan(0, 12);
            var tag = all.AsSpan(12, 16);
            var cipher = all.AsSpan(28);
            var plain = new byte[cipher.Length];

            using (var gcm = new AesGcm(key, 16))
                gcm.Decrypt(nonce, cipher, tag, plain);

            return Encoding.UTF8.GetString(plain);
        }
    }
}
