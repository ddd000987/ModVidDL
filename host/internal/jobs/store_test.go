package jobs

import (
	"errors"
	"strings"
	"testing"

	"modviddl/host/internal/protocol"
)

func TestStartRejectsInvalidPlaylistItem(t *testing.T) {
	for _, item := range []int{0, -1, 1001} {
		params := protocol.StartParams{
			ProbeParams: protocol.ProbeParams{Backend: "yt-dlp", URL: "https://example.com/video.mp4"},
			Format:      "best",
			Options:     &protocol.JobOptions{PlaylistItem: &item},
		}
		_, err := (Store{}).Start(t.Context(), params)
		var failure *protocol.ErrorInfo
		if !errors.As(err, &failure) || failure.Code != "bad_request" || !strings.Contains(failure.Message, "playlistItem") {
			t.Errorf("Start error for %d = %v, want bad_request for playlistItem", item, err)
		}
	}
}

func TestStartRejectsInvalidFileName(t *testing.T) {
	for _, tc := range []struct{ name, fileName string }{
		{"empty", ""},
		{"over 300 runes", strings.Repeat("\u732b", 301)},
		{"NUL", "before\x00after"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			params := protocol.StartParams{
				ProbeParams: protocol.ProbeParams{Backend: "yt-dlp", URL: "https://example.com/video.mp4"},
				Format:      "best",
				Options:     &protocol.JobOptions{FileName: &tc.fileName},
			}
			_, err := (Store{}).Start(t.Context(), params)
			var failure *protocol.ErrorInfo
			if !errors.As(err, &failure) || failure.Code != "bad_request" || !strings.Contains(failure.Message, "fileName") {
				t.Fatalf("Start error = %v, want bad_request for fileName", err)
			}
		})
	}
}
