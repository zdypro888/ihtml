package attachment

import (
	"bytes"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/zdypro888/ihtml"
	ai "github.com/zdypro888/ihtml/agent"
)

const (
	inputAttachmentBytes = 4 << 20
	inputAttachmentText  = 64 << 10
	inputAttachmentParts = 16
	WSReadLimit          = 6 << 20 // Room for the base64-encoded attachment budget and the text turn.
)

// Prepare validates browser uploads and extracts bounded plain text from Office files.
func Prepare(in []ihtml.ChatAttachment, allowPDF bool) ([]ai.InputAttachment, error) {
	if len(in) > inputAttachmentParts {
		return nil, errors.New("本轮附件过多，请分批发送。")
	}
	var total int
	out := make([]ai.InputAttachment, 0, len(in))
	for _, item := range in {
		total += len(item.Data)
		if len(item.Data) == 0 || total > inputAttachmentBytes {
			return nil, errors.New("附件为空或超过 4 MB，请缩小附件或分批发送。")
		}
		name := path.Base(strings.ReplaceAll(item.Name, "\\", "/"))
		if name == "" || name == "." || name == ".." || len(name) > 240 || !utf8.ValidString(name) || strings.ContainsFunc(name, unicode.IsControl) {
			return nil, errors.New("附件文件名无效。")
		}
		mime, data := item.MIME, item.Data
		switch mime {
		case "image/jpeg", "image/png":
			cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
			if err != nil || http.DetectContentType(data) != mime || cfg.Width <= 0 || cfg.Height <= 0 ||
				cfg.Width > 4096 || cfg.Height > 4096 || cfg.Width*cfg.Height > 8_000_000 {
				return nil, errors.New("图片或视频画面格式无效，或尺寸过大。")
			}
		case "application/pdf":
			if !allowPDF {
				return nil, errors.New("当前 AI 接口不支持 PDF，请改用 Responses 模式，或将所需页面上传为图片。")
			}
			if http.DetectContentType(data) != mime {
				return nil, errors.New("PDF 文件格式无效。")
			}
		case "text/plain":
			if !validTextAttachment(data) {
				return nil, errors.New("文本文件需要 UTF-8 编码，且不能超过 64 KB。")
			}
		case "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			"application/vnd.openxmlformats-officedocument.presentationml.presentation":
			var err error
			data, err = inputOfficeText(data, mime)
			if err != nil || !validTextAttachment(data) {
				return nil, errors.New("无法读取 Office 文件中的文本，或提取内容超过 64 KB。")
			}
			mime = "text/plain"
		default:
			return nil, errors.New("附件格式不支持。")
		}
		out = append(out, ai.InputAttachment{Name: name, MIME: mime, Data: data})
	}
	return out, nil
}

func validTextAttachment(data []byte) bool {
	return len(data) <= inputAttachmentText && len(bytes.TrimSpace(data)) > 0 && utf8.Valid(data) &&
		bytes.IndexFunc(data, func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' }) < 0
}
