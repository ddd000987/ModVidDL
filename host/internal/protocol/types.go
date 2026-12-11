package protocol

import "encoding/json"

type Config struct {
	DownloadDir   string `json:"downloadDir"`
	MaxConcurrent int    `json:"maxConcurrent"`
}

type ConfigPatch struct {
	DownloadDir   *string `json:"downloadDir,omitempty"`
	MaxConcurrent *int    `json:"maxConcurrent,omitempty"`
}

type BackendInfo struct {
	ID         string   `json:"id"`
	Components []string `json:"components"`
}

type ComponentStatus struct {
	ID        string `json:"id"`
	Installed bool   `json:"installed"`
	Version   string `json:"version,omitempty"`
	SizeBytes *int64 `json:"sizeBytes,omitempty"`
}

type ComponentResult struct {
	Components []ComponentStatus `json:"components"`
}

type EnsureParams struct {
	Backends []string `json:"backends"`
}

type PruneParams struct {
	KeepBackends []string `json:"keepBackends"`
}

type IDsParams struct {
	IDs []string `json:"ids,omitempty"`
}

type ComponentUpdate struct {
	ID   string `json:"id"`
	From string `json:"from"`
	To   string `json:"to"`
}

type UpdateResult struct {
	Updated []ComponentUpdate `json:"updated"`
	ComponentResult
}

type PruneResult struct {
	RemoveResult
	ComponentResult
}

type ComponentProgress struct {
	ID            string `json:"id"`
	Phase         string `json:"phase"`
	ReceivedBytes *int64 `json:"receivedBytes,omitempty"`
	TotalBytes    *int64 `json:"totalBytes,omitempty"`
}

// Source names the page a backend reads.
type Source struct {
	Backend string `json:"backend"`
	URL     string `json:"url"`
}

type ProbeParams struct {
	Source
	// PlaylistItem picks one entry when the page is a playlist, as JobOptions.PlaylistItem does.
	PlaylistItem *int `json:"playlistItem,omitempty"`
}

type ProbeResult struct {
	Title       string     `json:"title"`
	DurationSec *float64   `json:"durationSec,omitempty"`
	Thumbnail   string     `json:"thumbnail,omitempty"`
	Formats     []Format   `json:"formats"`
	Subtitles   []Subtitle `json:"subtitles"`
}

type Format struct {
	ID         string   `json:"id"`
	Ext        string   `json:"ext"`
	Kind       string   `json:"kind"`
	Height     *int     `json:"height,omitempty"`
	FPS        *float64 `json:"fps,omitempty"`
	VCodec     string   `json:"vcodec,omitempty"`
	ACodec     string   `json:"acodec,omitempty"`
	ABRKbps    *float64 `json:"abrKbps,omitempty"`
	TBRKbps    *float64 `json:"tbrKbps,omitempty"`
	SizeBytes  *int64   `json:"sizeBytes,omitempty"`
	SizeApprox *bool    `json:"sizeApprox,omitempty"`
}

type Subtitle struct {
	Lang string `json:"lang"`
	Name string `json:"name"`
	Auto bool   `json:"auto"`
}

type JobOptions struct {
	AudioOnly      string   `json:"audioOnly,omitempty"`
	Subtitles      []string `json:"subtitles,omitempty"`
	EmbedSubtitles bool     `json:"embedSubtitles,omitempty"`
	FileName       *string  `json:"fileName,omitempty"`
	PlaylistItem   *int     `json:"playlistItem,omitempty"`
}

type StartParams struct {
	Source
	Format  string          `json:"format"`
	Options *JobOptions     `json:"options,omitempty"`
	Meta    json.RawMessage `json:"meta,omitempty"`
}

type IDParams struct {
	ID string `json:"id"`
}

type Job struct {
	ID         string          `json:"id"`
	Backend    string          `json:"backend"`
	URL        string          `json:"url"`
	Format     string          `json:"format"`
	Options    JobOptions      `json:"options"`
	Meta       json.RawMessage `json:"meta"`
	State      string          `json:"state"`
	Title      string          `json:"title,omitempty"`
	Progress   *Progress       `json:"progress,omitempty"`
	OutputFile string          `json:"outputFile,omitempty"`
	Error      *ErrorInfo      `json:"error,omitempty"`
	CreatedAt  string          `json:"createdAt"`
	UpdatedAt  string          `json:"updatedAt"`
}

type Progress struct {
	Phase           string   `json:"phase"`
	Percent         *float64 `json:"percent,omitempty"`
	DownloadedBytes *int64   `json:"downloadedBytes,omitempty"`
	TotalBytes      *int64   `json:"totalBytes,omitempty"`
	SpeedBps        *float64 `json:"speedBps,omitempty"`
	ETASec          *float64 `json:"etaSec,omitempty"`
}

type JobResult struct {
	Job Job `json:"job"`
}

type ListResult struct {
	Jobs []Job `json:"jobs"`
}

type RemoveResult struct {
	Removed []string `json:"removed"`
}

type Empty struct{}
