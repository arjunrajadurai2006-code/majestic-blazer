import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './ChestSizeSlider.module.css';

const DEFAULT_SIZES = ['36R', '38R', '40R', '42R', '44R'];

export default function ChestSizeSlider({
  sizes = DEFAULT_SIZES,
  value = '',
  onChange,
}) {
  const trackRef = useRef(null);
  const dragIndexRef = useRef(null);

  const [isDragging, setIsDragging] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);

  const normalizedValue = String(value || '').trim().toUpperCase();
  const committedIndex = sizes.findIndex((sz) => sz.toUpperCase() === normalizedValue);

  const activeIndex = isDragging && dragIndex !== null ? dragIndex : committedIndex;
  const hasSelection = activeIndex >= 0;
  const thumbIndex = hasSelection ? activeIndex : 0;
  const maxIndex = Math.max(1, sizes.length - 1);
  const thumbPercent = (thumbIndex / maxIndex) * 100;
  const fillPercent = hasSelection ? (activeIndex / maxIndex) * 100 : 0;
  const displayedSize = hasSelection ? sizes[activeIndex] : 'All Sizes';

  const getIndexFromClientX = useCallback((clientX) => {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(ratio * maxIndex);
  }, [maxIndex]);

  const commitIndex = useCallback((idx) => {
    const nextSize = sizes[idx];
    if (!nextSize) return;
    if (nextSize.toUpperCase() !== normalizedValue) {
      onChange?.(nextSize);
    }
  }, [sizes, normalizedValue, onChange]);

  useEffect(() => {
    if (!isDragging) return undefined;

    const handlePointerMove = (e) => {
      const nextIdx = getIndexFromClientX(e.clientX);
      dragIndexRef.current = nextIdx;
      setDragIndex(nextIdx);
    };

    const handlePointerEnd = () => {
      const finalIdx = dragIndexRef.current;
      setIsDragging(false);
      setDragIndex(null);
      dragIndexRef.current = null;
      if (finalIdx !== null && finalIdx >= 0 && finalIdx < sizes.length) {
        commitIndex(finalIdx);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [isDragging, getIndexFromClientX, sizes.length, commitIndex]);

  const handleTrackPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const idx = getIndexFromClientX(e.clientX);
    dragIndexRef.current = idx;
    setDragIndex(idx);
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore if synthetic event lacks active pointerId
    }
  };

  const handleKeyDown = (e) => {
    let nextIdx = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      nextIdx = hasSelection ? Math.min(maxIndex, activeIndex + 1) : 0;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      nextIdx = hasSelection ? Math.max(0, activeIndex - 1) : 0;
    } else if (e.key === 'Home') {
      e.preventDefault();
      nextIdx = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      nextIdx = maxIndex;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!hasSelection) nextIdx = 0;
    } else if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Delete') {
      if (hasSelection) {
        e.preventDefault();
        onChange?.('');
      }
      return;
    }

    if (nextIdx !== null) {
      commitIndex(nextIdx);
    }
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <span className={styles.title} id="chest-size-slider-label">
          Chest Size
        </span>

        <div className={styles.readoutWrap}>
          <span
            className={`${styles.readout} ${hasSelection ? styles.readoutActive : ''}`}
            aria-live="polite"
          >
            {displayedSize}
          </span>

          {committedIndex >= 0 && (
            <button
              type="button"
              className={styles.clearSizeBtn}
              onClick={() => onChange?.('')}
              aria-label="Clear chest size filter"
            >
              All
            </button>
          )}
        </div>
      </div>

      <div className={styles.sliderWrap}>
        <div
          ref={trackRef}
          className={styles.railArea}
          onPointerDown={handleTrackPointerDown}
        >
          {/* Base Track */}
          <div className={styles.track} />

          {/* Active Track Fill */}
          <div
            className={styles.trackFill}
            style={{ width: `${fillPercent}%` }}
          />

          {/* Five Predefined Size Markers */}
          {sizes.map((sz, idx) => {
            const pct = (idx / maxIndex) * 100;
            const isSelected = hasSelection && idx === activeIndex;
            const isInRange = hasSelection && idx <= activeIndex;

            return (
              <button
                key={sz}
                type="button"
                tabIndex={-1}
                aria-label={`Select chest size ${sz}`}
                aria-pressed={isSelected}
                className={`${styles.markerBtn} ${isInRange ? styles.markerFilled : ''} ${isSelected ? styles.markerSelected : ''}`}
                style={{ left: `${pct}%` }}
                onClick={(e) => {
                  e.stopPropagation();
                  commitIndex(idx);
                }}
              >
                <span className={styles.markerDot} />
              </button>
            );
          })}

          {/* Draggable Circular Selector */}
          <div
            role="slider"
            tabIndex={0}
            aria-labelledby="chest-size-slider-label"
            aria-valuemin={0}
            aria-valuemax={maxIndex}
            aria-valuenow={hasSelection ? activeIndex : 0}
            aria-valuetext={displayedSize}
            className={`${styles.thumb} ${hasSelection ? styles.thumbActive : styles.thumbIdle} ${isDragging ? styles.thumbDragging : ''}`}
            style={{ left: `${thumbPercent}%` }}
            onKeyDown={handleKeyDown}
          >
            <span className={styles.thumbCore} />
          </div>
        </div>

        {/* Size Labels Directly Below Markers */}
        <div className={styles.labelsRow}>
          {sizes.map((sz, idx) => {
            const pct = (idx / maxIndex) * 100;
            const isSelected = hasSelection && idx === activeIndex;
            return (
              <button
                key={sz}
                type="button"
                className={`${styles.sizeLabelBtn} ${isSelected ? styles.sizeLabelActive : ''}`}
                style={{ left: `${pct}%` }}
                aria-pressed={isSelected}
                onClick={() => commitIndex(idx)}
              >
                {sz}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
