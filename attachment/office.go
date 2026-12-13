package attachment

import (
	"archive/zip"
	"bytes"
	"cmp"
	"encoding/xml"
	"io"
	"path"
	"slices"
	"strconv"
	"strings"
)

const sharedStringsPath = "xl/sharedStrings.xml"

type officeLayout struct {
	index, relations string
	prefix, entry    string
}

type officePage struct {
	file  *zip.File
	order uint64
	title string
}

// Select only reviewed, local XML parts. Relationships can order those parts,
// but can never add a new member, follow a URL or open a filesystem path.
func inputOfficeText(data []byte, mime string) ([]byte, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, err
	}
	var layout officeLayout
	sheet := strings.HasSuffix(mime, ".sheet")
	switch {
	case sheet:
		layout = officeLayout{"xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/worksheets/sheet", "sheet"}
	case strings.HasSuffix(mime, ".presentation"):
		layout = officeLayout{"ppt/presentation.xml", "ppt/_rels/presentation.xml.rels", "ppt/slides/slide", "sldId"}
	}
	parts := make(map[string]*zip.File)
	var pages []officePage
	var scanned uint64
	for _, part := range z.File {
		name := part.Name
		switch {
		case sheet && name == sharedStringsPath:
		case layout.index == "":
			if name != "word/document.xml" {
				continue
			}
			pages = append(pages, officePage{file: part})
		case name == layout.index || name == layout.relations:
		default:
			number, ok := strings.CutPrefix(name, layout.prefix)
			if !ok || !strings.HasSuffix(number, ".xml") {
				continue
			}
			n, err := strconv.ParseUint(strings.TrimSuffix(number, ".xml"), 10, 32)
			if err != nil || n == 0 {
				continue
			}
			pages = append(pages, officePage{file: part, order: n, title: path.Base(name)})
		}
		if parts[name] != nil {
			return nil, zip.ErrFormat
		}
		if part.UncompressedSize64 > inputAttachmentBytes-scanned {
			return nil, io.ErrShortBuffer
		}
		scanned += part.UncompressedSize64
		parts[name] = part
	}
	if len(pages) == 0 {
		return nil, zip.ErrFormat
	}
	if parts[layout.index] != nil || parts[layout.relations] != nil {
		pages, err = layout.orderedPages(parts)
		if err != nil {
			return nil, err
		}
	} else {
		// Some minimal exporters omit the package index. ZIP insertion order
		// is arbitrary and lexical order would put slide10 before slide2.
		slices.SortStableFunc(pages, func(a, b officePage) int { return cmp.Compare(a.order, b.order) })
	}
	var shared []string
	if part := parts[sharedStringsPath]; part != nil {
		shared, err = inputReadSpreadsheetStrings(part)
		if err != nil {
			return nil, err
		}
	}
	var out bytes.Buffer
	for _, page := range pages {
		if sheet {
			err = appendSpreadsheetSheet(&out, page, shared)
		} else {
			err = appendOfficePart(&out, page.file)
		}
		if err != nil {
			return nil, err
		}
	}
	return out.Bytes(), nil
}

func walkOfficeXML(part *zip.File, visit func(*xml.Decoder, xml.Token) error) error {
	reader, err := part.Open()
	if err != nil {
		return err
	}
	defer reader.Close()
	d := xml.NewDecoder(io.LimitReader(reader, int64(part.UncompressedSize64)+1))
	for {
		token, err := d.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if err := visit(d, token); err != nil {
			return err
		}
	}
}

// A user can reorder slides or tabs without changing any member names.
// Follow r:id in display order. Only a namespaced id is a relationship
// (presentation slides also have a separate numeric id).
func (l officeLayout) orderedPages(parts map[string]*zip.File) ([]officePage, error) {
	if parts[l.index] == nil || parts[l.relations] == nil {
		return nil, zip.ErrFormat
	}
	targets := make(map[string]*zip.File)
	err := walkOfficeXML(parts[l.relations], func(d *xml.Decoder, token xml.Token) error {
		tag, ok := token.(xml.StartElement)
		if !ok || tag.Name.Local != "Relationship" {
			return nil
		}
		var link struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
			Mode   string `xml:"TargetMode,attr"`
		}
		if err := d.DecodeElement(&link, &tag); err != nil {
			return err
		}
		if link.ID == "" || (link.Mode != "" && link.Mode != "Internal") {
			return nil
		}
		target, absolute := strings.CutPrefix(link.Target, "/")
		if !absolute {
			target = path.Dir(l.index) + "/" + strings.TrimPrefix(target, "./")
		}
		if strings.HasPrefix(target, l.prefix) && parts[target] != nil {
			if targets[link.ID] != nil {
				return zip.ErrFormat
			}
			targets[link.ID] = parts[target]
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	var pages []officePage
	seen := make(map[*zip.File]bool)
	err = walkOfficeXML(parts[l.index], func(_ *xml.Decoder, token xml.Token) error {
		tag, ok := token.(xml.StartElement)
		if !ok || tag.Name.Local != l.entry {
			return nil
		}
		var rel, title string
		for _, a := range tag.Attr {
			if a.Name.Local == "id" && a.Name.Space != "" {
				rel = a.Value
			}
			if a.Name.Local == "name" && a.Name.Space == "" {
				title = a.Value
			}
		}
		if file := targets[rel]; file != nil && !seen[file] {
			seen[file] = true
			pages = append(pages, officePage{file: file, title: cmp.Or(title, path.Base(file.Name))})
		}
		return nil
	})
	return pages, err
}

func appendText(out *bytes.Buffer, text string) error {
	if len(text) > inputAttachmentText-out.Len() {
		return io.ErrShortBuffer
	}
	out.WriteString(text)
	return nil
}

// Formatting splits a word into multiple runs. Only a paragraph or an
// explicit break separates text. Do not spend the budget on a trailing LF.
func appendOfficePart(out *bytes.Buffer, part *zip.File) error {
	paragraph := out.Len() > 0
	inTabStops := false
	return walkOfficeXML(part, func(d *xml.Decoder, token xml.Token) error {
		switch tag := token.(type) {
		case xml.EndElement:
			switch tag.Name.Local {
			case "p":
				paragraph = out.Len() > 0
			case "tabs":
				inTabStops = false
			}
		case xml.StartElement:
			var text string
			switch tag.Name.Local {
			case "t":
				if err := d.DecodeElement(&text, &tag); err != nil {
					return err
				}
			case "tabs":
				inTabStops = true
				return nil
			case "tab":
				if inTabStops { // Word paragraph formatting, not a literal tab.
					return nil
				}
				text = "\t"
			case "br", "cr":
				text = "\n"
			default:
				return nil
			}
			if text != "" && paragraph {
				if err := appendText(out, "\n"); err != nil {
					return err
				}
				paragraph = false
			}
			return appendText(out, text)
		}
		return nil
	})
}

type inputExcelString struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (s inputExcelString) value() string {
	if len(s.Runs) == 0 {
		return s.Text
	}
	var text strings.Builder
	text.WriteString(s.Text)
	for _, run := range s.Runs {
		text.WriteString(run.Text)
	}
	return text.String()
}

func inputReadSpreadsheetStrings(part *zip.File) ([]string, error) {
	var shared []string
	err := walkOfficeXML(part, func(d *xml.Decoder, token xml.Token) error {
		tag, ok := token.(xml.StartElement)
		if !ok || tag.Name.Local != "si" {
			return nil
		}
		var item inputExcelString
		if err := d.DecodeElement(&item, &tag); err != nil {
			return err
		}
		shared = append(shared, item.value())
		return nil
	})
	return shared, err
}

func appendSpreadsheetSheet(out *bytes.Buffer, page officePage, shared []string) error {
	first := true
	return walkOfficeXML(page.file, func(d *xml.Decoder, token xml.Token) error {
		tag, ok := token.(xml.StartElement)
		if !ok || tag.Name.Local != "c" {
			return nil
		}
		var cell struct {
			Position string           `xml:"r,attr"`
			Type     string           `xml:"t,attr"`
			Cached   string           `xml:"v"`
			Inline   inputExcelString `xml:"is"`
		}
		if err := d.DecodeElement(&cell, &tag); err != nil {
			return err
		}
		value := cell.Cached
		switch cell.Type {
		case "s":
			index, err := strconv.Atoi(strings.TrimSpace(value))
			if err != nil || index < 0 || index >= len(shared) {
				return io.ErrUnexpectedEOF
			}
			value = shared[index]
		case "inlineStr":
			value = cell.Inline.value()
		}
		if strings.TrimSpace(value) == "" {
			return nil
		}
		if first {
			if out.Len() > 0 {
				if err := appendText(out, "\n"); err != nil {
					return err
				}
			}
			if err := appendText(out, page.title); err != nil {
				return err
			}
			first = false
		}
		for _, text := range []string{"\n", cell.Position, ": ", value} {
			if err := appendText(out, text); err != nil {
				return err
			}
		}
		return nil
	})
}
