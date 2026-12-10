package i18n

import (
	"encoding/json"
	"strings"

	"golang.org/x/sys/windows"
	"modviddl/host/locales"
)

var getUserDefaultUILanguage = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetUserDefaultUILanguage")

type Catalog struct {
	local   map[string]string
	english map[string]string
}

func Default() Catalog {
	language, _, _ := getUserDefaultUILanguage.Call()
	return load(languageForID(uint16(language)))
}

func languageForID(id uint16) string {
	switch id {
	case 0x0404, 0x0C04, 0x1404:
		return "zh_TW"
	default:
		return "en"
	}
}

func load(language string) Catalog {
	english := read("en")
	if language == "en" {
		return Catalog{english: english}
	}
	return Catalog{local: read(language), english: english}
}

func read(language string) map[string]string {
	data, err := locales.Files.ReadFile(language + ".json")
	if err != nil {
		return nil
	}
	var messages map[string]string
	if json.Unmarshal(data, &messages) != nil {
		return nil
	}
	return messages
}

func (c Catalog) Text(key string, values map[string]string) string {
	message, ok := c.local[key]
	if !ok {
		message, ok = c.english[key]
	}
	if !ok {
		return key
	}
	if len(values) == 0 {
		return message
	}
	replacements := make([]string, 0, len(values)*2)
	for name, value := range values {
		replacements = append(replacements, "{"+name+"}", value)
	}
	return strings.NewReplacer(replacements...).Replace(message)
}
