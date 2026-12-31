//! Shared, platform-independent Lockin logic.
//!
//! The Windows native shell and the Android Compose shell both link this crate;
//! it owns the data model, schedule math, palette rules, focus sessions and
//! derived numbers. No UI, file or network code lives here.

pub mod enforce;
pub mod format;
pub mod model;
pub mod palette;
pub mod schedule;
pub mod state;

pub use enforce::*;
pub use format::*;
pub use model::*;
pub use palette::*;
pub use schedule::*;
pub use state::*;
