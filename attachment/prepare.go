package attachment

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"path"
	"strconv"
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
	return len(bytes.TrimSpace(data)) > 0 && len(data) <= inputAttachmentText && utf8.Valid(data) &&
		!strings.ContainsFunc(string(data), func(r rune) bool { return unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' })
}

// Read text only from the Office package parts that contain document content.
// No external relationships, macros, archive paths or embedded resources are opened.
func inputOfficeText(data []byte, mime string) ([]byte, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	var scanned uint64
	var shared []string
	for _, part := range z.File {
		if !inputOfficePart(part.Name, mime) {
			continue
		}
		if part.UncompressedSize64 > 4<<20-scanned {
			return nil, io.ErrShortBuffer
		}
		scanned += part.UncompressedSize64
		if part.Name == "xl/sharedStrings.xml" {
			shared, err = inputReadSpreadsheetStrings(part)
			if err != nil {
				return nil, err
			}
		}
	}
	for _, part := range z.File {
		if !inputOfficePart(part.Name, mime) || part.Name == "xl/sharedStrings.xml" {
			continue
		}
		if strings.HasPrefix(part.Name, "xl/worksheets/") {
			if err := appendSpreadsheetSheet(&out, part, shared); err != nil {
				return nil, err
			}
		} else if err := appendOfficePart(&out, part); err != nil {
			return nil, err
		}
	}
	return out.Bytes(), nil
}

func inputOfficePart(name, mime string) bool {
	switch {
	case strings.HasSuffix(mime, ".document"):
		return name == "word/document.xml"
	case strings.HasSuffix(mime, ".sheet"):
		return name == "xl/sharedStrings.xml" || (strings.HasPrefix(name, "xl/worksheets/sheet") && strings.HasSuffix(name, ".xml"))
	default:
		return strings.HasPrefix(name, "ppt/slides/slide") && strings.HasSuffix(name, ".xml")
	}
}

func appendOfficePart(out *bytes.Buffer, part *zip.File) error {
	reader, err := part.Open()
	if err != nil {
		return err
	}
	defer reader.Close()
	decoder := xml.NewDecoder(io.LimitReader(reader, int64(part.UncompressedSize64)+1))
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "t" {
			continue
		}
		var value string
		if err := decoder.DecodeElement(&value, &start); err != nil {
			return err
		}
		if err := appendText(out, value); err != nil {
			return err
		}
	}
}

func appendText(out *bytes.Buffer, line string) error {
	if out.Len()+len(line)+1 > inputAttachmentText {
		return io.ErrShortBuffer
	}
	out.WriteString(line)
	out.WriteByte('\n')
	return nil
}

type inputExcelString struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (s inputExcelString) value() string {
	var text strings.Builder
	text.WriteString(s.Text)
	for _, run := range s.Runs {
		text.WriteString(run.Text)
	}
	return text.String()
}

func inputReadSpreadsheetStrings(part *zip.File) ([]string, error) {
	reader, err := part.Open()
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	decoder := xml.NewDecoder(io.LimitReader(reader, int64(part.UncompressedSize64)+1))
	var doc struct {
		Items []inputExcelString `xml:"si"`
	}
	if err := decoder.Decode(&doc); err != nil {
		return nil, err
	}
	stringsByIndex := make([]string, len(doc.Items))
	for i, item := range doc.Items {
		stringsByIndex[i] = item.value()
	}
	return stringsByIndex, nil
}

func appendSpreadsheetSheet(out *bytes.Buffer, part *zip.File, shared []string) error {
	reader, err := part.Open()
	if err != nil {
		return err
	}
	defer reader.Close()
	if err := appendText(out, path.Base(part.Name)); err != nil {
		return err
	}
	decoder := xml.NewDecoder(io.LimitReader(reader, int64(part.UncompressedSize64)+1))
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "c" {
			continue
		}
		var cell struct {
			Position string           `xml:"r,attr"`
			Type     string           `xml:"t,attr"`
			Cached   string           `xml:"v"`
			Inline   inputExcelString `xml:"is"`
		}
		if err := decoder.DecodeElement(&cell, &start); err != nil {
			return err
		}
		value := cell.Cached
		switch cell.Type {
		case "s":
			index, err := strconv.Atoi(value)
			if err != nil || index < 0 || index >= len(shared) {
				return io.ErrUnexpectedEOF
			}
			value = shared[index]
		case "inlineStr":
			value = cell.Inline.value()
		}
		if value != "" {
			if err := appendText(out, cell.Position+": "+value); err != nil {
				return err
			}
		}
	}
}
