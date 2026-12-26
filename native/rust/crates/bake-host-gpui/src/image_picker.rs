//! File paths originate only from the OS chooser. No JS-supplied path is opened.
use std::fs::{self, File};
use std::io::{Cursor, Read};
use std::path::PathBuf;

use bake_jsi::JsiValue;
use bake_services::file_address::file_address;
use gpui::{App, PathPromptOptions, Task};
use image::{ImageFormat, ImageReader};

use crate::dialogs::ERR_NO_WINDOW;
use crate::host::{DesktopHostHandle, DesktopModuleResult};

#[derive(Default)]
pub(crate) enum ImagePicker {
    #[default]
    Idle,
    Pending {
        id: u32,
        count: usize,
        bytes: u64,
    },
    // Dropping the view or replacing its Hermes runtime cancels the waiting task.
    Active {
        id: u32,
        _task: Task<()>,
    },
}

impl ImagePicker {
    pub fn request(&mut self, id: u32, args: &[JsiValue], window: usize) -> DesktopModuleResult {
        if window == 0 {
            return DesktopModuleResult::Sync(Err(ERR_NO_WINDOW.into()));
        }
        if !matches!(self, Self::Idle) {
            return DesktopModuleResult::Sync(Err("E_BUSY: image chooser already open".into()));
        }
        let [JsiValue::Number(count), JsiValue::Number(bytes)] = args else {
            return DesktopModuleResult::Sync(Err(
                "E_ARGUMENT: expected image count and byte limits".into(),
            ));
        };
        if ![*count, *bytes]
            .into_iter()
            .all(|n| (1.0..=u32::MAX as f64).contains(&n) && n.fract() == 0.0)
        {
            return DesktopModuleResult::Sync(Err("E_ARGUMENT: invalid image limits".into()));
        }
        *self = Self::Pending {
            id,
            count: *count as usize,
            bytes: *bytes as u64,
        };
        DesktopModuleResult::AsyncPending
    }

    // Open on the next GPUI tick, outside the synchronous JSI callback.
    pub fn present(&mut self, cx: &App, handle: &DesktopHostHandle) {
        let Self::Pending { id, count, bytes } = *self else {
            return;
        };
        let selection = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: count > 1,
            prompt: None,
        });
        let handle = handle.clone();
        let task = cx.spawn(async move |cx| {
            let result = match selection.await {
                Ok(Ok(Some(paths))) => {
                    cx.background_executor()
                        .spawn(async move { read_images(paths, count, bytes) })
                        .await
                }
                Ok(Ok(None)) => Ok(JsiValue::Array(vec![])),
                Ok(Err(error)) => Err(format!("E_FAILED: {error}")),
                Err(_) => Err("E_FAILED: image chooser closed unexpectedly".into()),
            };
            handle.settle_promise(id, result);
        });
        *self = Self::Active { id, _task: task };
    }

    pub fn settled(&mut self, req_id: u32) {
        if matches!(self, Self::Active { id, .. } if *id == req_id) {
            *self = Self::Idle;
        }
    }
}

fn read_images(paths: Vec<PathBuf>, count: usize, mut remaining: u64) -> Result<JsiValue, String> {
    let mut images = Vec::new();
    let read_error = |e| format!("E_FAILED: cannot read selected image: {e}");
    for path in paths.into_iter().take(count) {
        let meta = fs::symlink_metadata(&path).map_err(read_error)?;
        if !meta.is_file() {
            return Err("E_ARGUMENT: select a regular image file".into());
        }
        let limit_error = "E_TOO_LARGE: selected images exceed the byte limit";
        if meta.len() > remaining {
            return Err(limit_error.into());
        }
        // Bound the read even if the file grows after the size check.
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        File::open(&path)
            .map_err(read_error)?
            .take(remaining + 1)
            .read_to_end(&mut bytes)
            .map_err(read_error)?;
        remaining = remaining
            .checked_sub(bytes.len() as u64)
            .ok_or(limit_error)?;
        let reader = ImageReader::new(Cursor::new(&bytes))
            .with_guessed_format()
            .map_err(read_error)?;
        let mime = match reader.format() {
            Some(ImageFormat::Png) => "image/png",
            Some(ImageFormat::Jpeg) => "image/jpeg",
            Some(ImageFormat::Gif) => "image/gif",
            Some(ImageFormat::WebP) => "image/webp",
            _ => return Err("E_ARGUMENT: choose a PNG, JPEG, GIF or WebP image".into()),
        };
        reader
            .into_dimensions()
            .map_err(|_| "E_ARGUMENT: invalid image header")?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        // A network path of Windows has no address, and an image takes the path too.
        let uri = match (file_address(&path), path.to_str()) {
            (Ok(address), _) => address,
            (_, Some(path)) => path.into(),
            (Err(why), None) => return Err(format!("E_ARGUMENT: {why}: {}", path.display())),
        };
        images.push(JsiValue::Object(vec![
            ("name".into(), JsiValue::String(name.into_owned())),
            ("uri".into(), JsiValue::String(uri)),
            ("type".into(), JsiValue::String(mime.into())),
            ("bytes".into(), JsiValue::Bytes(bytes)),
        ]));
    }
    Ok(JsiValue::Array(images))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selected_images_keep_bytes_and_preview_uri_within_count_and_byte_limits() {
        let directory = std::env::temp_dir().join(format!("bake-picker-{}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        let photo = directory.join("내 a#b%20c 사진.png");
        let fake = directory.join("fake.png");
        image::RgbaImage::new(2, 1).save(&photo).unwrap();
        let bytes = fs::read(&photo).unwrap();
        let size = bytes.len() as u64;
        fs::write(&fake, b"\x89PNG\r\n\x1a\nnot an image").unwrap();

        let picked = read_images(vec![photo.clone(), fake.clone()], 1, size).unwrap();
        let files = picked.as_array().unwrap();
        assert_eq!(files.len(), 1);
        let file = &files[0];
        assert_eq!(file.get("name").unwrap().as_str(), Some("내 a#b%20c 사진.png"));
        assert_eq!(file.get("type").unwrap().as_str(), Some("image/png"));
        assert_eq!(
            file.get("bytes").unwrap().as_bytes(),
            Some(bytes.as_slice())
        );
        let uri = file.get("uri").unwrap().as_str().unwrap();
        assert!(uri.ends_with("/%EB%82%B4%20a%23b%2520c%20%EC%82%AC%EC%A7%84.png"), "{uri}");
        assert_eq!(crate::images::load_source_bytes(uri, None).unwrap(), bytes);
        let too_large = read_images(vec![photo.clone(), photo], 2, 2 * size - 1);
        let bad_image = read_images(vec![fake], 1, size);
        let folder = read_images(vec![directory.clone()], 1, size);
        fs::remove_dir_all(directory).unwrap();
        assert!(too_large.unwrap_err().contains("E_TOO_LARGE"));
        assert!(folder.unwrap_err().contains("E_ARGUMENT"));
        assert!(bad_image.unwrap_err().contains("E_ARGUMENT"));
    }
}
