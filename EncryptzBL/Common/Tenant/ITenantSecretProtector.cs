namespace EncryptzBL.Common.Tenant
{
    /// <summary>
    /// Encrypts/decrypts the ServiceDB password stored in
    /// MainDB.dbo.CompanyConnections.DbPasswordEnc. Registry passwords are never
    /// stored in plaintext.
    /// </summary>
    public interface ITenantSecretProtector
    {
        /// <summary>Encrypt a plaintext secret for storage in the registry.</summary>
        string Protect(string plaintext);

        /// <summary>Decrypt a value read from the registry.</summary>
        string Unprotect(string ciphertext);

        /// <summary>
        /// True when the stored value is already written with the current key and format,
        /// so the rotation worker leaves it alone.
        /// </summary>
        bool IsCurrent(string ciphertext) => true;
    }
}
