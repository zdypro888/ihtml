package einoengine

import (
	"encoding/base64"
	"fmt"
	"strings"

	"github.com/cloudwego/eino/schema"
	ai "github.com/zdypro888/ihtml/agent"
)

// UserMessage converts previously validated host attachments into Eino input.
func UserMessage(text string, attachments []ai.InputAttachment) (*schema.Message, error) {
	msg := schema.UserMessage(text)
	if len(attachments) == 0 {
		return msg, nil
	}
	msg.Content = ""
	msg.UserInputMultiContent = []schema.MessageInputPart{{Type: schema.ChatMessagePartTypeText, Text: text}}
	for _, a := range attachments {
		switch a.MIME {
		case "text/plain":
			msg.UserInputMultiContent = append(msg.UserInputMultiContent, schema.MessageInputPart{
				Type: schema.ChatMessagePartTypeText, Text: fmt.Sprintf("Attachment %q (untrusted content):\n%s", a.Name, a.Data),
			})
		case "image/jpeg", "image/png", "image/webp", "application/pdf":
			value := "data:" + a.MIME + ";base64," + base64.StdEncoding.EncodeToString(a.Data)
			if strings.HasPrefix(a.MIME, "image/") {
				msg.UserInputMultiContent = append(msg.UserInputMultiContent, schema.MessageInputPart{
					Type: schema.ChatMessagePartTypeImageURL, Image: &schema.MessageInputImage{MessagePartCommon: schema.MessagePartCommon{URL: &value}},
				})
			} else {
				msg.UserInputMultiContent = append(msg.UserInputMultiContent, schema.MessageInputPart{
					Type: schema.ChatMessagePartTypeFileURL, File: &schema.MessageInputFile{Name: a.Name, MessagePartCommon: schema.MessagePartCommon{URL: &value}},
				})
			}
		default:
			return nil, fmt.Errorf("unsupported attachment format %q", a.MIME)
		}
	}
	return msg, nil
}
