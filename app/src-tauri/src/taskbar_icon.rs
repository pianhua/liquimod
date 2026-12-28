use tauri::image::Image;

const ICON: &[u8] = include_bytes!("../icons/icon.ico");
const BASE_SIZE: f64 = 32.0;

fn image_for_scale(scale_factor: f64) -> std::io::Result<Image<'static>> {
    let size = (BASE_SIZE * scale_factor).ceil() as u32;
    let directory = ico::IconDir::read(std::io::Cursor::new(ICON))?;
    // Pick the closest frame that covers the target size, or the largest frame if none does.
    let entry = directory
        .entries()
        .iter()
        .min_by_key(|entry| (entry.width() < size, entry.width().abs_diff(size)))
        .ok_or_else(|| std::io::Error::other("application icon contains no frames"))?;
    let frame = entry.decode()?;
    Ok(Image::new_owned(
        frame.rgba_data().to_vec(),
        frame.width(),
        frame.height(),
    ))
}

pub fn update(window: &tauri::Window, scale_factor: f64) {
    let result = image_for_scale(scale_factor)
        .map_err(tauri::Error::Io)
        .and_then(|icon| window.set_icon(icon));
    if let Err(error) = result {
        tracing::warn!(%error, "无法设置与 Windows 缩放匹配的任务栏图标");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_a_sharp_icon_frame_for_windows_scaling() {
        for (scale, expected_size) in [
            (1.0, 32),
            (1.25, 40),
            (1.5, 48),
            (1.75, 64),
            (2.0, 64),
            (12.0, 256),
        ] {
            let image = image_for_scale(scale).unwrap();
            assert_eq!(
                (image.width(), image.height()),
                (expected_size, expected_size)
            );
        }
    }
}
