import { describe, expect, it } from "vitest";
import {
  extractYoutubeVideoId,
  isExactVideo,
  isVideoResource,
  mergeWatchRanges,
  uniqueWatchedSeconds,
  watchPercentFromSeconds,
} from "@/features/learning/watch-progress";

describe("Growth Studio watch-progress and resource truthfulness helpers", () => {
  it("merges overlapping and adjacent watched ranges without double-counting", () => {
    const merged = mergeWatchRanges([
      [0, 12],
      [10, 25],
      [25.2, 40],
      [60, 75],
    ]);
    expect(merged).toEqual([
      [0, 40],
      [60, 75],
    ]);
    expect(uniqueWatchedSeconds(merged)).toBe(55);
  });

  it("computes watch percentage bounded cleanly between 0 and 100", () => {
    expect(watchPercentFromSeconds(55, 100)).toBe(55);
    expect(watchPercentFromSeconds(150, 100)).toBe(100);
    expect(watchPercentFromSeconds(20, 0)).toBe(0);
  });

  it("distinguishes exact playable YouTube videos from suggested search queries", () => {
    expect(extractYoutubeVideoId("https://www.youtube.com/watch?v=abcDEF_123")).toBe("abcDEF_123");
    expect(extractYoutubeVideoId("https://www.youtube.com/results?search_query=fastapi")).toBeNull();
    expect(
      isExactVideo({
        resource_type: "youtube_search",
        url: "https://www.youtube.com/results?search_query=fastapi",
      }),
    ).toBe(false);
    expect(
      isVideoResource({
        resource_type: "youtube_search",
        url: "https://www.youtube.com/results?search_query=fastapi",
      }),
    ).toBe(true);
  });
});
