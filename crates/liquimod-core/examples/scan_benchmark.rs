//! 只使用临时仓库。运行 cargo run --release -p liquimod-core --example scan_benchmark
use liquimod_core::library::Library;
use std::time::{Duration, Instant};

const MOD_COUNT: usize = 1000;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let tmp = tempfile::tempdir()?;
    let lib = Library::init(tmp.path())?;
    for i in 0..MOD_COUNT {
        let path = lib
            .layout
            .mod_dir(&format!("Character{}", i % 25), &format!("Mod{i}"));
        std::fs::create_dir_all(&path)?;
        std::fs::write(path.join("mod.ini"), b"[Constants]")?;
    }
    let measure = || -> liquimod_core::error::Result<_> {
        let before = lib.db.migration_revision()?.0;
        let start = Instant::now();
        let mods = lib.scan()?;
        let elapsed = start.elapsed();
        assert_eq!(mods.len(), MOD_COUNT);
        let writes = lib.db.migration_revision()?.0 - before;
        println!("{MOD_COUNT} mods in {elapsed:?}, changed rows = {writes}");
        Ok((elapsed, writes))
    };
    measure()?;
    let mut repeats = [Duration::ZERO; 5];
    for elapsed in &mut repeats {
        let (time, writes) = measure()?;
        assert_eq!(writes, 0, "unchanged scan modified the index");
        *elapsed = time;
    }
    repeats.sort_unstable();
    println!("Median rescan time = {:?}", repeats[repeats.len() / 2]);
    Ok(())
}
