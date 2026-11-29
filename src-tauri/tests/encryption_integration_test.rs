use std::fs::{self, File};
use std::path::{Path, PathBuf};

use file_encryption_tool_lib::crypto::decryption::{
    decrypt_file_stream, recover_authenticated_metadata,
};
use file_encryption_tool_lib::crypto::encryption::encrypt_file_stream;
use file_encryption_tool_lib::crypto::format::{EncryptedFileHeader, DEFAULT_CHUNK_SIZE};
use file_encryption_tool_lib::crypto::key_derivation::{derive_key_argon2id, Argon2ParamsConfig};
use file_encryption_tool_lib::crypto::random::Salt;
use file_encryption_tool_lib::errors::AppError;
use file_encryption_tool_lib::models::decryption::DecryptionRequest;
use file_encryption_tool_lib::models::encryption::EncryptionRequest;
use file_encryption_tool_lib::services::{DecryptionService, EncryptionService};
use tempfile::tempdir;

fn has_temp_files(dir: &Path) -> bool {
    fs::read_dir(dir)
        .expect("failed to read test directory")
        .filter_map(Result::ok)
        .any(|entry| {
            entry
                .file_name()
                .to_str()
                .map(|name| name.starts_with(".aegis_tmp_"))
                .unwrap_or(false)
        })
}

#[test]
fn test_encryption_and_decryption_stream() {
    let temp_dir = tempdir().expect("failed to create temp dir");

    let input_path = temp_dir.path().join("test_document.txt");
    let encrypted_path = temp_dir.path().join("test_document.txt.enc");
    let decrypted_path = temp_dir.path().join("test_document_decrypted.txt");

    let test_content =
        b"The quick brown fox jumps over the lazy dog. Highly sensitive document content.";
    fs::write(&input_path, test_content).expect("failed to write test file");

    let password = "SuperSecretPassword123!";
    let salt = Salt::generate().expect("failed to generate salt");
    let argon2_params = Argon2ParamsConfig::default();
    let encryption_key = derive_key_argon2id(password, salt.as_bytes(), Some(&argon2_params))
        .expect("failed to derive encryption key");

    // Test direct crypto stream encryption
    let (bytes_encrypted, encrypted_output_bytes) = encrypt_file_stream(
        &input_path,
        &encrypted_path,
        &encryption_key,
        salt,
        argon2_params,
        DEFAULT_CHUNK_SIZE,
        None,
        None,
    )
    .expect("encryption failed");

    assert!(encrypted_path.exists());
    assert_eq!(bytes_encrypted, test_content.len() as u64);
    assert!(encrypted_output_bytes > bytes_encrypted);
    assert_eq!(
        fs::metadata(&encrypted_path)
            .expect("failed to stat encrypted file")
            .len(),
        encrypted_output_bytes
    );

    // Parse header and derive decryption key from stored salt & Argon2id params
    let mut enc_file = File::open(&encrypted_path).expect("failed to open encrypted file");
    let header =
        EncryptedFileHeader::read_from(&mut enc_file).expect("failed to read encrypted header");
    let decryption_key = derive_key_argon2id(
        password,
        header.salt.as_bytes(),
        Some(&header.argon2_params),
    )
    .expect("failed to derive decryption key");
    let metadata = recover_authenticated_metadata(&header, &decryption_key)
        .expect("failed to authenticate metadata");
    assert_eq!(metadata.file_size, test_content.len() as u64);

    // Test direct crypto stream decryption
    let (encrypted_bytes_read, bytes_decrypted) = decrypt_file_stream(
        &encrypted_path,
        &decrypted_path,
        &decryption_key,
        &header,
        metadata.file_size,
        None,
        None,
    )
    .expect("decryption failed");

    assert!(decrypted_path.exists());
    assert!(encrypted_bytes_read > 0);
    assert_eq!(bytes_decrypted, test_content.len() as u64);

    let decrypted_content = fs::read(&decrypted_path).expect("failed to read decrypted file");
    assert_eq!(test_content.to_vec(), decrypted_content);
}

#[test]
fn test_wrong_password_rejected_without_valid_plaintext() {
    let temp_dir = tempdir().expect("failed to create temp dir");

    let input_path = temp_dir.path().join("secret_notes.txt");
    let encrypted_path = temp_dir.path().join("secret_notes.txt.enc");
    let bad_decrypted_path = temp_dir.path().join("bad_decrypted.txt");

    let plaintext = b"Confidential credentials and recovery phrases.";
    fs::write(&input_path, plaintext).expect("failed to write plaintext file");

    let correct_password = "SuperSecretPassword123!";
    let salt = Salt::generate().expect("failed to generate salt");
    let argon2_params = Argon2ParamsConfig::default();
    let correct_key = derive_key_argon2id(correct_password, salt.as_bytes(), Some(&argon2_params))
        .expect("failed to derive encryption key");

    encrypt_file_stream(
        &input_path,
        &encrypted_path,
        &correct_key,
        salt,
        argon2_params,
        DEFAULT_CHUNK_SIZE,
        None,
        None,
    )
    .expect("encryption failed");

    let mut enc_file = File::open(&encrypted_path).expect("failed to open encrypted file");
    let header = EncryptedFileHeader::read_from(&mut enc_file).expect("failed to parse header");

    // Derive a different key from the wrong password using the header's salt and params
    let wrong_key = derive_key_argon2id(
        "WrongPassword!",
        header.salt.as_bytes(),
        Some(&header.argon2_params),
    )
    .expect("key derivation for wrong password should succeed");

    // Metadata authentication must reject the wrong key
    let meta_err = recover_authenticated_metadata(&header, &wrong_key)
        .expect_err("metadata authentication must fail with wrong key");
    assert!(matches!(meta_err, AppError::AuthenticationFailed(_)));

    // Stream decryption with the wrong key must also fail authentication and leave no plaintext
    let stream_err = decrypt_file_stream(
        &encrypted_path,
        &bad_decrypted_path,
        &wrong_key,
        &header,
        plaintext.len() as u64,
        None,
        None,
    )
    .expect_err("stream decryption must fail with wrong key");
    assert!(matches!(stream_err, AppError::AuthenticationFailed(_)));

    if bad_decrypted_path.exists() {
        let written = fs::read(&bad_decrypted_path).expect("failed to inspect bad output");
        assert!(
            written.is_empty(),
            "failed decryption must not write plaintext bytes"
        );
    }

    // Service-level decryption with wrong password must fail and leave no output file
    let service_output_path = temp_dir.path().join("service_bad_decrypted.txt");
    let dec_service = DecryptionService::new();
    let dec_req = DecryptionRequest {
        input_path: encrypted_path.to_string_lossy().to_string(),
        output_path: Some(service_output_path.to_string_lossy().to_string()),
        output_dir: None,
        password: "WrongPassword!".to_string(),
        overwrite: Some(true),
    };
    let service_err = dec_service
        .decrypt_file(dec_req, None, None)
        .expect_err("service decryption must fail with wrong password");
    assert!(matches!(service_err, AppError::AuthenticationFailed(_)));
    assert!(!service_output_path.exists());
    assert!(!has_temp_files(temp_dir.path()));
}

#[test]
fn test_tampered_encrypted_file_rejected() {
    let temp_dir = tempdir().expect("failed to create temp dir");

    let input_path = temp_dir.path().join("tamper_source.txt");
    let encrypted_path = temp_dir.path().join("tamper_source.txt.enc");
    let decrypted_path = temp_dir.path().join("tamper_restored.txt");

    let plaintext = b"Authenticated payload that must resist bit-flipping attacks.";
    fs::write(&input_path, plaintext).expect("failed to write source file");

    let password = "TamperTestPassword123!";
    let salt = Salt::generate().expect("failed to generate salt");
    let argon2_params = Argon2ParamsConfig::default();
    let key = derive_key_argon2id(password, salt.as_bytes(), Some(&argon2_params))
        .expect("failed to derive key");

    encrypt_file_stream(
        &input_path,
        &encrypted_path,
        &key,
        salt,
        argon2_params,
        DEFAULT_CHUNK_SIZE,
        None,
        None,
    )
    .expect("encryption failed");

    // Flip a byte inside the encrypted chunk payload / Poly1305 authentication tag
    let mut tampered_bytes = fs::read(&encrypted_path).expect("failed to read encrypted file");
    let last_idx = tampered_bytes.len() - 1;
    tampered_bytes[last_idx] ^= 0xFF;
    fs::write(&encrypted_path, &tampered_bytes).expect("failed to write tampered file");

    let mut enc_file = File::open(&encrypted_path).expect("failed to open tampered file");
    let header = EncryptedFileHeader::read_from(&mut enc_file).expect("failed to read header");
    let metadata =
        recover_authenticated_metadata(&header, &key).expect("header metadata was untouched");

    let stream_err = decrypt_file_stream(
        &encrypted_path,
        &decrypted_path,
        &key,
        &header,
        metadata.file_size,
        None,
        None,
    )
    .expect_err("tampered ciphertext must fail authentication");
    assert!(matches!(stream_err, AppError::AuthenticationFailed(_)));

    if decrypted_path.exists() {
        let written = fs::read(&decrypted_path).expect("failed to inspect output");
        assert!(written.is_empty());
    }

    // Also verify service cleans up temp files and does not emit final output on tamper failure
    let service_output_path = temp_dir.path().join("tamper_service_out.txt");
    let dec_service = DecryptionService::new();
    let dec_req = DecryptionRequest {
        input_path: encrypted_path.to_string_lossy().to_string(),
        output_path: Some(service_output_path.to_string_lossy().to_string()),
        output_dir: None,
        password: password.to_string(),
        overwrite: Some(true),
    };
    let svc_err = dec_service
        .decrypt_file(dec_req, None, None)
        .expect_err("service must reject tampered file");
    assert!(matches!(svc_err, AppError::AuthenticationFailed(_)));
    assert!(!service_output_path.exists());
    assert!(!has_temp_files(temp_dir.path()));
}

#[test]
fn test_empty_file_encryption_and_decryption() {
    let temp_dir = tempdir().expect("failed to create temp dir");

    let input_path = temp_dir.path().join("empty.txt");
    let encrypted_path = temp_dir.path().join("empty.txt.enc");
    let decrypted_path = temp_dir.path().join("empty_decrypted.txt");

    fs::write(&input_path, b"").expect("failed to create empty file");

    let password = "EmptyFilePassword123!";
    let salt = Salt::generate().expect("failed to generate salt");
    let argon2_params = Argon2ParamsConfig::default();
    let key = derive_key_argon2id(password, salt.as_bytes(), Some(&argon2_params))
        .expect("failed to derive key");

    let (bytes_encrypted, encrypted_output_bytes) = encrypt_file_stream(
        &input_path,
        &encrypted_path,
        &key,
        salt,
        argon2_params,
        DEFAULT_CHUNK_SIZE,
        None,
        None,
    )
    .expect("empty file encryption should succeed");

    assert_eq!(bytes_encrypted, 0);
    assert!(encrypted_output_bytes > 0);
    assert!(encrypted_path.exists());

    let mut enc_file = File::open(&encrypted_path).expect("failed to open encrypted empty file");
    let header = EncryptedFileHeader::read_from(&mut enc_file).expect("failed to read header");
    let decryption_key = derive_key_argon2id(
        password,
        header.salt.as_bytes(),
        Some(&header.argon2_params),
    )
    .expect("failed to derive decryption key");
    let metadata = recover_authenticated_metadata(&header, &decryption_key)
        .expect("failed to recover metadata");
    assert_eq!(metadata.file_size, 0);

    let (encrypted_bytes_read, bytes_decrypted) = decrypt_file_stream(
        &encrypted_path,
        &decrypted_path,
        &decryption_key,
        &header,
        metadata.file_size,
        None,
        None,
    )
    .expect("empty file decryption should succeed");

    assert!(encrypted_bytes_read > 0);
    assert_eq!(bytes_decrypted, 0);
    assert_eq!(
        fs::read(&decrypted_path).expect("failed to read decrypted empty file"),
        b""
    );
}

#[test]
fn test_temp_file_cleanup_after_failed_operations() {
    let temp_dir = tempdir().expect("failed to create temp dir");
    let input_path = temp_dir.path().join("cleanup_source.txt");
    let cancelled_enc_path = temp_dir.path().join("cancelled.enc");
    let valid_enc_path = temp_dir.path().join("valid.enc");
    let failed_dec_path = temp_dir.path().join("failed_dec.txt");

    fs::write(&input_path, b"Data for temp file cleanup verification")
        .expect("failed to write source file");

    let enc_service = EncryptionService::new();
    let dec_service = DecryptionService::new();

    // 1. Cancelled encryption must clean up its .aegis_tmp_* file and leave no final output
    let cancelled_req = EncryptionRequest {
        input_path: input_path.to_string_lossy().to_string(),
        output_path: Some(cancelled_enc_path.to_string_lossy().to_string()),
        output_dir: None,
        password: "CleanupPassword123!".to_string(),
        overwrite: Some(true),
    };
    let cancel_err = enc_service
        .encrypt_file(cancelled_req, None, Some(&|| true))
        .expect_err("cancelled encryption must return error");
    assert!(matches!(cancel_err, AppError::Cancelled(_)));
    assert!(!cancelled_enc_path.exists());
    assert!(!has_temp_files(temp_dir.path()));

    // 2. Create a valid encrypted file, then trigger failed decryption with wrong password
    let valid_req = EncryptionRequest {
        input_path: input_path.to_string_lossy().to_string(),
        output_path: Some(valid_enc_path.to_string_lossy().to_string()),
        output_dir: None,
        password: "CleanupPassword123!".to_string(),
        overwrite: Some(true),
    };
    enc_service
        .encrypt_file(valid_req, None, None)
        .expect("encryption should succeed");
    assert!(!has_temp_files(temp_dir.path()));

    let bad_dec_req = DecryptionRequest {
        input_path: valid_enc_path.to_string_lossy().to_string(),
        output_path: Some(failed_dec_path.to_string_lossy().to_string()),
        output_dir: None,
        password: "IncorrectPassword!".to_string(),
        overwrite: Some(true),
    };
    let dec_err = dec_service
        .decrypt_file(bad_dec_req, None, None)
        .expect_err("wrong password decryption must fail");
    assert!(matches!(dec_err, AppError::AuthenticationFailed(_)));
    assert!(!failed_dec_path.exists());
    assert!(!has_temp_files(temp_dir.path()));
}

#[test]
fn test_encryption_service_full_workflow() {
    let temp_dir = tempdir().expect("failed to create temp dir");

    let input_path = temp_dir.path().join("sample_data.bin");
    let data: Vec<u8> = (0..10000).map(|i| (i % 256) as u8).collect();
    fs::write(&input_path, &data).expect("failed to write binary test file");

    let enc_service = EncryptionService::new();
    let dec_service = DecryptionService::new();

    let password = "AegisStrongPassword2026!";

    // Run encryption service with temporary output directory
    let req = EncryptionRequest {
        input_path: input_path.to_string_lossy().to_string(),
        output_path: None,
        output_dir: Some(temp_dir.path().to_string_lossy().to_string()),
        password: password.to_string(),
        overwrite: Some(true),
    };

    let enc_res = enc_service
        .encrypt_file(req, None, None)
        .expect("service encryption failed");
    assert!(PathBuf::from(&enc_res.output_path).exists());
    assert_eq!(enc_res.original_size, data.len() as u64);
    assert!(enc_res.encrypted_size > enc_res.original_size);

    // Run decryption service
    let dec_req = DecryptionRequest {
        input_path: enc_res.output_path.clone(),
        output_path: None,
        output_dir: Some(temp_dir.path().to_string_lossy().to_string()),
        password: password.to_string(),
        overwrite: Some(true),
    };

    let dec_res = dec_service
        .decrypt_file(dec_req, None, None)
        .expect("service decryption failed");
    assert_eq!(dec_res.decrypted_size, data.len() as u64);

    let restored_bytes = fs::read(&dec_res.output_path).expect("failed to read decrypted output");
    assert_eq!(data, restored_bytes);
    assert!(!has_temp_files(temp_dir.path()));
}
