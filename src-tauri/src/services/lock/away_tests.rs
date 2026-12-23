use super::*;

struct NoStore;
impl PinStore for NoStore {
    fn get(&self) -> AppResult<String> {
        Err(AppError::LockError)
    }
    fn set(&self, _: &str) -> AppResult<()> {
        Ok(())
    }
    fn delete(&self) -> AppResult<()> {
        Ok(())
    }
}

const MINUTE: Duration = Duration::from_secs(60);

fn inner(enabled: bool, away: Away) -> Inner {
    let service = LockService {
        path: PathBuf::new(),
        store: Box::new(NoStore),
        inner: Mutex::new(Inner {
            prefs: Preferences {
                enabled,
                timeout_minutes: 5,
            },
            locked: false,
            failures: 0,
            retry_at: None,
            unfocused_at: Some(away),
        }),
    };
    service.inner.into_inner().unwrap()
}

#[test]
fn suspended_time_counts_through_the_wall_clock() {
    let away = Away::now();
    let later = away.wall + 120 * MINUTE;
    assert!(LockService::away_expired(
        &inner(true, away),
        away.at + MINUTE,
        later
    ));
    assert!(!LockService::away_expired(
        &inner(false, away),
        away.at + MINUTE,
        later
    ));
}

#[test]
fn a_clock_set_back_does_not_skip_the_delay() {
    let away = Away::now();
    let earlier = away.wall - 60 * MINUTE;
    assert!(away.expired(5 * MINUTE, away.at + MINUTE, earlier));
    assert!(away.expired(5 * MINUTE, away.at + 6 * MINUTE, away.wall + MINUTE));
}

#[test]
fn a_short_absence_stays_unlocked() {
    let away = Away::now();
    assert!(!LockService::away_expired(
        &inner(true, away),
        away.at + MINUTE,
        away.wall + MINUTE
    ));
}
