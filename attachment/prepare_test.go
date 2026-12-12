package attachment

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"

	"github.com/zdypro888/ihtml"
)

func TestAttachmentValidation(t *testing.T) {
	bad := []ihtml.ChatAttachment{
		{Name: "claimed.jpg", MIME: "image/jpeg", Data: []byte("plain text")},
		{Name: "data.txt", MIME: "text/plain", Data: []byte{0x00, 0xff}},
		{Name: "large.txt", MIME: "text/plain", Data: bytes.Repeat([]byte("A"), inputAttachmentText+1)},
		{Name: "report.pdf", MIME: "application/pdf", Data: []byte("%PDF-1.4\n")},
	}
	for _, item := range bad {
		if _, err := Prepare([]ihtml.ChatAttachment{item}, false); err == nil {
			t.Fatalf("accepted invalid attachment %s", item.Name)
		}
	}
}

func TestSpreadsheetPositionsAndSharedStrings(t *testing.T) {
	var archive bytes.Buffer
	writer := zip.NewWriter(&archive)
	for name, content := range map[string]string{
		"xl/sharedStrings.xml":     `<sst><si><r><t>有效</t></r><r><t>投注</t></r></si></sst>`,
		"xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>120</v></c><c r="C1" t="inlineStr"><is><t>CNY</t></is></c></row></sheetData></worksheet>`,
	} {
		part, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	parts, err := Prepare([]ihtml.ChatAttachment{{
		Name: "report.xlsx", MIME: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", Data: archive.Bytes(),
	}}, true)
	if err != nil || len(parts) != 1 || parts[0].MIME != "text/plain" || !strings.Contains(string(parts[0].Data), "A1: 有效投注\nB1: 120\nC1: CNY") {
		t.Fatalf("spreadsheet context=%+v err=%v", parts, err)
	}
}
