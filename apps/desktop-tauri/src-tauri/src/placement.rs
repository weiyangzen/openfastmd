/// Optical-center preview placement and centered in-place width-tier resizing
/// shared across Windows and Linux desktop shells.

pub const EDGE_INSET: f64 = 20.0;
pub const READING_HEIGHT_RATIO: f64 = 0.82;
pub const MIN_READING_HEIGHT: f64 = 560.0;
/// Top-down optical center ratio (~46% of remaining vertical space above, ~54% below).
pub const OPTICAL_TOP_BIAS: f64 = 0.46;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub fn comfortable_reading_height(work_height: f64) -> f64 {
    let available = (work_height - EDGE_INSET * 2.0).max(320.0);
    let target = (work_height * READING_HEIGHT_RATIO).round();
    let floor = MIN_READING_HEIGHT.min(available);
    target.clamp(floor, available)
}

pub fn optical_preview_rect(work_area: LogicalRect, requested_width: f64) -> LogicalRect {
    let available_width = (work_area.width - EDGE_INSET * 2.0).max(320.0);
    let available_height = (work_area.height - EDGE_INSET * 2.0).max(320.0);
    let width = requested_width.clamp(320.0, available_width);
    let height = comfortable_reading_height(work_area.height);

    let min_x = work_area.x + EDGE_INSET;
    let max_x = (work_area.x + work_area.width - EDGE_INSET - width).max(min_x);
    let min_y = work_area.y + EDGE_INSET;
    let max_y = (work_area.y + work_area.height - EDGE_INSET - height).max(min_y);

    let x = (min_x + (available_width - width) * 0.5)
        .round()
        .clamp(min_x, max_x);
    let y = (min_y + (available_height - height) * OPTICAL_TOP_BIAS)
        .round()
        .clamp(min_y, max_y);

    LogicalRect {
        x,
        y,
        width,
        height,
    }
}

pub fn centered_resize_rect(
    current: LogicalRect,
    requested_width: f64,
    work_area: LogicalRect,
) -> LogicalRect {
    let available_width = (work_area.width - EDGE_INSET * 2.0).max(320.0);
    let available_height = (work_area.height - EDGE_INSET * 2.0).max(320.0);
    let width = requested_width.clamp(320.0, available_width);
    let height = if current.height > 0.0 {
        current
            .height
            .clamp(MIN_READING_HEIGHT.min(available_height), available_height)
    } else {
        comfortable_reading_height(work_area.height)
    };

    let min_x = work_area.x + EDGE_INSET;
    let max_x = (work_area.x + work_area.width - EDGE_INSET - width).max(min_x);
    let min_y = work_area.y + EDGE_INSET;
    let max_y = (work_area.y + work_area.height - EDGE_INSET - height).max(min_y);

    let center_x = current.x + current.width * 0.5;
    let center_y = current.y + current.height * 0.5;
    let x = (center_x - width * 0.5).round().clamp(min_x, max_x);
    let y = (center_y - height * 0.5).round().clamp(min_y, max_y);

    LogicalRect {
        x,
        y,
        width,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn optical_preview_centers_with_comfortable_reading_height() {
        let monitor = LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1040.0,
        };
        let rect = optical_preview_rect(monitor, 960.0);
        assert_eq!(rect.width, 960.0);
        assert_eq!(rect.height, 853.0);
        assert_eq!(rect.x, 480.0);
        let top_gap = rect.y - monitor.y;
        let bottom_gap = (monitor.y + monitor.height) - (rect.y + rect.height);
        assert!(top_gap < bottom_gap);
        assert!(top_gap >= EDGE_INSET);
        assert!(bottom_gap >= EDGE_INSET);
    }

    #[test]
    fn centered_resize_preserves_midpoint_and_clamps_to_work_area() {
        let monitor = LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        };
        let initial = optical_preview_rect(monitor, 960.0);
        let resized = centered_resize_rect(initial, 1440.0, monitor);
        assert_eq!(resized.width, 1400.0);
        assert_eq!(resized.height, initial.height);
        assert!(resized.x >= EDGE_INSET);
        assert!(resized.x + resized.width <= monitor.width - EDGE_INSET);
        assert!(((resized.x + resized.width * 0.5) - (initial.x + initial.width * 0.5)).abs() <= 1.0);
    }
}
