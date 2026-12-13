using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace EncryptzBL.Common.Platform
{
    /// <summary>Backups copied to Google Drive (MainDB 82): the names, the recovery key and the sign-in.</summary>
    public static class BackupDriveRules
    {
        /// <summary>Only the files Encryptz puts on the account: no Google review needed, nothing else is seen.</summary>
        public const string Scope = "https://www.googleapis.com/auth/drive.file";
        public const string AuthUrl = "https://accounts.google.com/o/oauth2/v2/auth";
        public const string CallbackPath = "/platform/backups/drive-callback";
        public const string DefaultFolder = "Encryptz Backups";
        public const string FileExtension = ".bak.ezbk";
        /// <summary>How long one upload may take before it is given up (tried again an hour later).</summary>
        public static readonly TimeSpan UploadTimeout = TimeSpan.FromHours(6);

        /// <summary>The address Google sends the user back to: the console's own page, http(s) only, no query.</summary>
        public static string? RedirectProblem(string? redirectUri)
        {
            if (!Uri.TryCreate(redirectUri ?? "", UriKind.Absolute, out var u)
                || (u.Scheme != Uri.UriSchemeHttps && u.Scheme != Uri.UriSchemeHttp)
                || u.Query.Length > 0 || u.Fragment.Length > 0 || u.UserInfo.Length > 0
                || !string.Equals(u.AbsolutePath, CallbackPath, StringComparison.Ordinal))
                return "The page address to come back to is not valid.";
            return null;
        }

        public static string? FolderProblem(string? name)
        {
            var text = (name ?? "").Trim();
            if (text.Length == 0) return null;
            if (text.Length > 100) return "Give a folder name of at most 100 characters.";
            if (text.Any(c => char.IsControl(c) || c is '/' or '\\')) return "The folder name may not have / or \\.";
            return null;
        }

        /// <summary>The Google sign-in address for "Connect Google Drive".</summary>
        public static string ConsentUrl(string clientId, string redirectUri, string state)
            => AuthUrl + "?response_type=code"
               + "&client_id=" + Uri.EscapeDataString(clientId)
               + "&redirect_uri=" + Uri.EscapeDataString(redirectUri)
               + "&scope=" + Uri.EscapeDataString(Scope)
               + "&access_type=offline&prompt=consent&include_granted_scopes=false"
               + "&state=" + Uri.EscapeDataString(state);

        public static string NewState() => Convert.ToHexString(RandomNumberGenerator.GetBytes(24));

        /// <summary>The name on Drive: tenant code, when it was taken and what kind: ACME_20261213_0200_Daily.bak.ezbk.</summary>
        public static string FileName(string companyCode, DateTime startedAt, string? tier, string reason)
        {
            var code = new string((companyCode ?? "").Where(ch => char.IsAsciiLetterOrDigit(ch) || ch is '_' or '-').ToArray());
            var kind = new string((tier ?? reason ?? "").Where(char.IsAsciiLetterOrDigit).ToArray());
            return $"{(code.Length == 0 ? "tenant" : code)}_{startedAt:yyyyMMdd_HHmm}_{(kind.Length == 0 ? "Backup" : kind)}{FileExtension}";
        }

        // ── the recovery key: the 32 bytes of the AES-256 key, written as EZBK-XXXX-XXXX-… (base32) ──

        private const string Base32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

        public static byte[] NewKey() => RandomNumberGenerator.GetBytes(32);

        public static string RecoveryKey(byte[] key)
        {
            if (key is not { Length: 32 }) throw new ArgumentException("The key is 32 bytes.");
            var sb = new StringBuilder();
            int buffer = 0, bits = 0;
            foreach (var b in key)
            {
                buffer = (buffer << 8) | b;
                bits += 8;
                while (bits >= 5) { sb.Append(Base32[(buffer >> (bits - 5)) & 31]); bits -= 5; }
            }
            if (bits > 0) sb.Append(Base32[(buffer << (5 - bits)) & 31]);
            var text = sb.ToString();   // 52 characters
            return "EZBK-" + string.Join("-", Enumerable.Range(0, (text.Length + 3) / 4).Select(i => text.Substring(i * 4, Math.Min(4, text.Length - i * 4))));
        }

        /// <summary>The key from a recovery key as typed (spaces, dashes and case do not matter); null when it is not one.</summary>
        public static byte[]? ParseRecoveryKey(string? text)
        {
            var t = new string((text ?? "").ToUpperInvariant().Where(c => !char.IsWhiteSpace(c) && c != '-').ToArray());
            if (t.StartsWith("EZBK", StringComparison.Ordinal)) t = t[4..];
            if (t.Length != 52) return null;
            var bytes = new List<byte>(33);
            int buffer = 0, bits = 0;
            foreach (var c in t)
            {
                var v = Base32.IndexOf(c);
                if (v < 0) return null;
                buffer = (buffer << 5) | v;
                bits += 5;
                if (bits >= 8) { bytes.Add((byte)(buffer >> (bits - 8))); bits -= 8; }
            }
            return bytes.Count == 32 ? bytes.ToArray() : null;
        }

        /// <summary>The last four characters of the recovery key: shown so it can be recognised.</summary>
        public static string KeyHint(byte[] key) => RecoveryKey(key)[^4..];
    }

    /// <summary>
    /// The encrypted file on Drive (.bak.ezbk): AES-256-GCM in chunks of 1 MiB, so a backup of any size
    /// is encrypted as it is read. Layout: "EZBK", version 1, chunk size (int32), nonce prefix (8 bytes),
    /// plain length (int64); then per chunk the cipher text and its 16-byte tag. Each chunk's nonce is the
    /// prefix and its number; its additional data is the header, its number and whether it is the last,
    /// so chunks cannot be swapped, dropped or cut off. Read back by tools/backup-drive/decrypt-backup.js.
    /// </summary>
    public static class BackupCrypto
    {
        public const int ChunkSize = 1 << 20;
        public const int TagSize = 16;
        public const int HeaderSize = 4 + 1 + 4 + 8 + 8;
        private static readonly byte[] Magic = "EZBK"u8.ToArray();

        public static long Chunks(long plainLength) => Math.Max(1, (plainLength + ChunkSize - 1) / ChunkSize);

        public static long EncryptedLength(long plainLength) => HeaderSize + plainLength + Chunks(plainLength) * TagSize;

        internal static byte[] Header(byte[] noncePrefix, long plainLength, int chunkSize = ChunkSize)
        {
            var h = new byte[HeaderSize];
            Magic.CopyTo(h, 0);
            h[4] = 1;
            BinaryPrimitives.WriteInt32BigEndian(h.AsSpan(5), chunkSize);
            noncePrefix.CopyTo(h, 9);
            BinaryPrimitives.WriteInt64BigEndian(h.AsSpan(17), plainLength);
            return h;
        }

        internal static (byte[] Nonce, byte[] Aad) ChunkParams(byte[] header, uint index, bool last)
        {
            var nonce = new byte[12];
            Array.Copy(header, 9, nonce, 0, 8);
            BinaryPrimitives.WriteUInt32BigEndian(nonce.AsSpan(8), index);
            var aad = new byte[HeaderSize + 5];
            header.CopyTo(aad, 0);
            BinaryPrimitives.WriteUInt32BigEndian(aad.AsSpan(HeaderSize), index);
            aad[HeaderSize + 4] = last ? (byte)1 : (byte)0;
            return (nonce, aad);
        }

        /// <summary>A read-only stream of the encrypted file, made as it is read (its Length is known up front).</summary>
        public static Stream Encrypting(Stream plain, long plainLength, byte[] key) => new EncryptingStream(plain, plainLength, key);

        /// <summary>Decrypts a whole .ezbk into the output; throws CryptographicException when the key is wrong or the file was changed.</summary>
        public static void Decrypt(Stream input, Stream output, byte[] key)
        {
            var header = new byte[HeaderSize];
            input.ReadExactly(header);
            if (!header.AsSpan(0, 4).SequenceEqual(Magic) || header[4] != 1) throw new CryptographicException("Not an Encryptz backup copy.");
            var chunk = BinaryPrimitives.ReadInt32BigEndian(header.AsSpan(5));
            var plainLength = BinaryPrimitives.ReadInt64BigEndian(header.AsSpan(17));
            if (chunk <= 0 || chunk > 64 << 20 || plainLength < 0) throw new CryptographicException("The copy's header is not valid.");
            var count = Math.Max(1, (plainLength + chunk - 1) / chunk);
            using var aes = new AesGcm(key, TagSize);
            var cipher = new byte[chunk];
            var plain = new byte[chunk];
            var tag = new byte[TagSize];
            long left = plainLength;
            for (uint i = 0; i < count; i++)
            {
                var n = (int)Math.Min(chunk, left);
                input.ReadExactly(cipher, 0, n);
                input.ReadExactly(tag);
                var (nonce, aad) = ChunkParams(header, i, i == count - 1);
                aes.Decrypt(nonce, cipher.AsSpan(0, n), tag, plain.AsSpan(0, n), aad);
                output.Write(plain, 0, n);
                left -= n;
            }
            if (input.ReadByte() != -1) throw new CryptographicException("The copy has more data than it says.");
        }

        private sealed class EncryptingStream : Stream
        {
            private readonly Stream _plain;
            private readonly long _plainLength;
            private readonly AesGcm _aes;
            private readonly byte[] _header;
            private readonly long _chunks;
            private readonly byte[] _in = new byte[ChunkSize];
            private byte[] _out;
            private int _outPos, _outLen;
            private uint _index;
            private long _position, _plainRead;

            public EncryptingStream(Stream plain, long plainLength, byte[] key)
            {
                _plain = plain;
                _plainLength = plainLength;
                _aes = new AesGcm(key, TagSize);
                _header = Header(RandomNumberGenerator.GetBytes(8), plainLength);
                _chunks = Chunks(plainLength);
                _out = _header;
                _outLen = _header.Length;
            }

            public override bool CanRead => true;
            public override bool CanSeek => false;
            public override bool CanWrite => false;
            public override long Length => EncryptedLength(_plainLength);
            public override long Position { get => _position; set => throw new NotSupportedException(); }

            private bool Next()
            {
                if (_index >= _chunks) return false;
                var n = (int)Math.Min(ChunkSize, _plainLength - _plainRead);
                var got = 0;
                while (got < n)
                {
                    var r = _plain.Read(_in, got, n - got);
                    if (r == 0) throw new IOException("The backup file is shorter than it was when the copy started.");
                    got += r;
                }
                _plainRead += n;
                var last = _index == _chunks - 1;
                var (nonce, aad) = ChunkParams(_header, _index, last);
                var buf = new byte[n + TagSize];
                _aes.Encrypt(nonce, _in.AsSpan(0, n), buf.AsSpan(0, n), buf.AsSpan(n, TagSize), aad);
                _out = buf;
                _outPos = 0;
                _outLen = buf.Length;
                _index++;
                return true;
            }

            public override int Read(byte[] buffer, int offset, int count)
            {
                if (_outPos >= _outLen && !Next()) return 0;
                var n = Math.Min(count, _outLen - _outPos);
                Array.Copy(_out, _outPos, buffer, offset, n);
                _outPos += n;
                _position += n;
                return n;
            }

            public override void Flush() { }
            public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
            public override void SetLength(long value) => throw new NotSupportedException();
            public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

            protected override void Dispose(bool disposing)
            {
                if (disposing) _aes.Dispose();
                base.Dispose(disposing);
            }
        }
    }
}
