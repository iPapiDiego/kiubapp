//! Validación de versiones y horas UTC del informe.

pub(super) fn valid_version(value: &str) -> bool {
    if value.is_empty()
        || value.len() > 32
        || !value.as_bytes().first().is_some_and(u8::is_ascii_digit)
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'+' | b'-'))
    {
        return false;
    }
    let core = value.split(['+', '-']).next().unwrap_or("");
    let mut parts = core.split('.');
    let (Some(major), Some(minor), Some(patch), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    [major, minor, patch]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

pub(super) fn valid_hour(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 17 {
        return false;
    }
    let digits = |range: std::ops::Range<usize>| -> Option<u32> {
        bytes
            .get(range)
            .filter(|slice| slice.iter().all(u8::is_ascii_digit))
            .map(|slice| {
                slice
                    .iter()
                    .fold(0u32, |acc, digit| acc * 10 + u32::from(digit - b'0'))
            })
    };
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes[10] != b'T'
        || bytes[13] != b':'
        || bytes[16] != b'Z'
    {
        return false;
    }
    let Some(year) = digits(0..4) else {
        return false;
    };
    let Some(month) = digits(5..7) else {
        return false;
    };
    let Some(day) = digits(8..10) else {
        return false;
    };
    let Some(hour) = digits(11..13) else {
        return false;
    };
    year >= 1970
        && (1..=12).contains(&month)
        && (1..=31).contains(&day)
        && hour <= 23
        && &bytes[14..16] == b"00"
}

/// Formatea segundos Unix como hora UTC truncada (`AAAA-MM-DDTHH:00Z`).
pub(super) fn utc_hour(unix_secs: u64) -> String {
    let hour_secs = unix_secs - (unix_secs % 3600);
    let days = (hour_secs / 86_400) as i64;
    let hour = (hour_secs % 86_400) / 3600;
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:00Z")
}

pub(super) fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = (z - era * 146_097) as u64;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era as i64 + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}
