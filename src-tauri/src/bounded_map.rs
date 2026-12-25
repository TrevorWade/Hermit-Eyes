use std::collections::HashMap;
use std::hash::Hash;
use std::time::{Duration, Instant};

pub struct BoundedTtlMap<K, V> {
    entries: HashMap<K, (V, Instant, u64)>,
    max_entries: usize,
    ttl: Duration,
    access_seq: u64,
}

impl<K: Eq + Hash, V> BoundedTtlMap<K, V> {
    pub fn new(max_entries: usize, ttl: Duration) -> Self {
        Self {
            entries: HashMap::new(),
            max_entries,
            ttl,
            access_seq: 0,
        }
    }

    pub fn insert(&mut self, key: K, value: V) {
        if self.max_entries == 0 {
            self.entries.clear();
            return;
        }

        self.purge_expired();

        self.access_seq = self.access_seq.wrapping_add(1);
        let seq = self.access_seq;
        self.entries.insert(key, (value, Instant::now(), seq));

        while self.entries.len() > self.max_entries {
            let min_seq = self
                .entries
                .values()
                .map(|(_, _, access)| *access)
                .min();
            if let Some(target_seq) = min_seq {
                let mut removed = false;
                self.entries.retain(|_, (_, _, access)| {
                    if !removed && *access == target_seq {
                        removed = true;
                        false
                    } else {
                        true
                    }
                });
            } else {
                break;
            }
        }
    }

    pub fn get(&mut self, key: &K) -> Option<&V> {
        let expired = match self.entries.get(key) {
            Some((_, inserted_at, _)) => inserted_at.elapsed() >= self.ttl,
            None => return None,
        };
        if expired {
            self.entries.remove(key);
            return None;
        }

        self.access_seq = self.access_seq.wrapping_add(1);
        let seq = self.access_seq;
        self.entries.get_mut(key).map(|(value, _, access)| {
            *access = seq;
            &*value
        })
    }

    pub fn get_cloned(&mut self, key: &K) -> Option<V>
    where
        V: Clone,
    {
        self.get(key).cloned()
    }

    pub fn remove(&mut self, key: &K) -> Option<V> {
        self.entries.remove(key).map(|(value, _, _)| value)
    }

    pub fn retain<F: FnMut(&K, &mut V) -> bool>(&mut self, mut f: F) {
        self.entries.retain(|k, (v, _, _)| f(k, v));
    }

    pub fn purge_expired(&mut self) {
        let ttl = self.ttl;
        self.entries
            .retain(|_, (_, inserted_at, _)| inserted_at.elapsed() < ttl);
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;

    #[test]
    fn evicts_least_recently_used_entry_when_exceeding_max_entries() {
        let mut map = BoundedTtlMap::new(2, Duration::from_secs(60));
        map.insert("a", 1);
        map.insert("b", 2);
        map.insert("c", 3);

        assert_eq!(map.len(), 2);
        assert_eq!(map.get(&"a"), None);
        assert_eq!(map.get(&"b"), Some(&2));
        assert_eq!(map.get(&"c"), Some(&3));
    }

    #[test]
    fn accessing_entry_refreshes_lru_recency() {
        let mut map = BoundedTtlMap::new(2, Duration::from_secs(60));
        map.insert("a", 1);
        map.insert("b", 2);
        assert_eq!(map.get(&"a"), Some(&1));

        map.insert("c", 3);

        assert_eq!(map.len(), 2);
        assert_eq!(map.get(&"b"), None);
        assert_eq!(map.get(&"a"), Some(&1));
        assert_eq!(map.get(&"c"), Some(&3));
    }

    #[test]
    fn expired_entries_return_none_and_are_purged() {
        let mut map = BoundedTtlMap::new(4, Duration::from_millis(25));
        map.insert("ephemeral", 42);
        assert_eq!(map.get_cloned(&"ephemeral"), Some(42));

        thread::sleep(Duration::from_millis(40));

        assert_eq!(map.get(&"ephemeral"), None);
        assert!(map.is_empty());

        map.insert("stale", 99);
        thread::sleep(Duration::from_millis(40));
        map.purge_expired();
        assert_eq!(map.len(), 0);
    }

    #[test]
    fn zero_max_entries_stores_nothing() {
        let mut map = BoundedTtlMap::new(0, Duration::from_secs(60));
        map.insert("a", 1);
        assert!(map.is_empty());
        assert_eq!(map.get(&"a"), None);
    }
}
