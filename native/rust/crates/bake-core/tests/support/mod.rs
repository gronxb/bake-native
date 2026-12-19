//! A document with the same preallocated root as its recording host.
use bake_host::MockHostConfig;

pub type MockDoc = bake_core::doc::Doc<MockHostConfig>;

pub fn mock_doc() -> Box<MockDoc> {
    MockDoc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}
