package ytdlp

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strconv"
	"strings"

	"modviddl/host/internal/backendapi"
	"modviddl/host/internal/protocol"
)

type toolFormat struct {
	ID     string   `json:"format_id"`
	Ext    string   `json:"ext"`
	Height *int     `json:"height"`
	FPS    *float64 `json:"fps"`
	VCodec string   `json:"vcodec"`
	ACodec string   `json:"acodec"`
	ABR    *float64 `json:"abr"`
	TBR    *float64 `json:"tbr"`
	Size   *int64   `json:"filesize"`
	Approx *int64   `json:"filesize_approx"`
}

type captions map[string][]struct {
	Name string `json:"name"`
}

func parseProbe(data []byte) (protocol.ProbeResult, error) {
	// With --playlist-items, -J prints the playlist with the picked entry inside it.
	var playlist struct {
		Type    string            `json:"_type"`
		Entries []json.RawMessage `json:"entries"`
	}
	if err := json.Unmarshal(data, &playlist); err != nil {
		return protocol.ProbeResult{}, err
	}
	if playlist.Type == "playlist" {
		if len(playlist.Entries) == 0 {
			return protocol.ProbeResult{}, errors.New("the playlist has no such entry")
		}
		return parseProbe(playlist.Entries[0])
	}
	var info struct {
		Title     string       `json:"title"`
		Duration  *float64     `json:"duration"`
		Thumbnail string       `json:"thumbnail"`
		Formats   []toolFormat `json:"formats"`
		Subtitles captions     `json:"subtitles"`
		Automatic captions     `json:"automatic_captions"`
	}
	if err := json.Unmarshal(data, &info); err != nil {
		return protocol.ProbeResult{}, err
	}
	result := protocol.ProbeResult{
		Title: info.Title, DurationSec: info.Duration, Thumbnail: info.Thumbnail,
		Formats: []protocol.Format{}, Subtitles: []protocol.Subtitle{},
	}
	for _, f := range info.Formats {
		if f.Ext == "mhtml" || f.ID == "" {
			continue
		}
		vcodec, acodec := f.VCodec, f.ACodec
		if vcodec == "none" {
			vcodec = ""
		}
		if acodec == "none" {
			acodec = ""
		}
		var kind string
		switch {
		case vcodec != "" && acodec != "":
			kind = "av"
		case vcodec != "":
			kind = "video"
		case acodec != "":
			kind = "audio"
		default:
			continue
		}
		format := protocol.Format{ID: f.ID, Ext: f.Ext, Kind: kind, Height: f.Height, FPS: f.FPS, VCodec: vcodec, ACodec: acodec, ABRKbps: f.ABR, TBRKbps: f.TBR}
		format.SizeBytes = f.Size
		approx := f.Size == nil
		if approx {
			format.SizeBytes = f.Approx
		}
		if format.SizeBytes != nil {
			format.SizeApprox = &approx
		}
		result.Formats = append(result.Formats, format)
		if len(result.Formats) == 200 {
			break
		}
	}
	result.Subtitles = appendCaptions(result.Subtitles, info.Subtitles, false)
	result.Subtitles = appendCaptions(result.Subtitles, info.Automatic, true)
	return result, nil
}

func appendCaptions(result []protocol.Subtitle, source captions, automatic bool) []protocol.Subtitle {
	langs := make([]string, 0, len(source))
	for lang := range source {
		langs = append(langs, lang)
	}
	slices.Sort(langs)
	for _, lang := range langs {
		formats := source[lang]
		if len(formats) == 0 {
			continue
		}
		name := lang
		for _, format := range formats {
			if format.Name != "" {
				name = format.Name
				break
			}
		}
		result = append(result, protocol.Subtitle{Lang: lang, Name: name, Auto: automatic})
	}
	return result
}

func parseLine(line string, fileName *string) (backendapi.Update, string) {
	var update backendapi.Update
	if value, ok := strings.CutPrefix(line, "MVDL_T "); ok {
		update.Title = value
		if fileName != nil {
			update.Title = *fileName
		}
	} else if value, ok := strings.CutPrefix(line, "MVDL_F "); ok {
		return update, value
	} else if value, ok := strings.CutPrefix(line, "MVDL_P "); ok {
		update.Progress = parseProgress(value)
	} else {
		for _, prefix := range []string{"[Merger]", "[ExtractAudio]", "[EmbedSubtitle]", "[FixupM3u8]"} {
			if strings.HasPrefix(line, prefix) {
				update.Progress = &protocol.Progress{Phase: "postprocess"}
				break
			}
		}
	}
	return update, ""
}

func parseProgress(fields string) *protocol.Progress {
	parts := strings.Split(fields, "|")
	if len(parts) != 6 || (parts[0] != "downloading" && parts[0] != "finished") {
		return nil
	}
	progress := &protocol.Progress{
		Phase: "download", DownloadedBytes: byteCount(parts[1]), TotalBytes: byteCount(parts[2]),
		SpeedBps: number(parts[4]), ETASec: number(parts[5]),
	}
	if progress.TotalBytes == nil || *progress.TotalBytes == 0 {
		progress.TotalBytes = byteCount(parts[3])
	}
	if progress.DownloadedBytes != nil && progress.TotalBytes != nil && *progress.TotalBytes > 0 {
		percent := min(100, 100*float64(*progress.DownloadedBytes)/float64(*progress.TotalBytes))
		progress.Percent = &percent
	}
	return progress
}

func byteCount(value string) *int64 {
	n, err := strconv.ParseInt(value, 10, 64)
	if err != nil || n < 0 {
		return nil
	}
	return &n
}

func number(value string) *float64 {
	n, err := strconv.ParseFloat(value, 64)
	if err != nil || n < 0 || math.IsNaN(n) || math.IsInf(n, 0) {
		return nil
	}
	return &n
}
